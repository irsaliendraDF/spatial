// UndoRedo: the list of steps that can be taken back. A step is either one
// thing added (a line or a shape) or a clear of the whole drawing. What was
// removed is kept as plain data, not as the old meshes, so it can be rebuilt.
import * as THREE from 'three';
import { AppState } from '../AppState.js';
import { castsShadow, buildBrushMaterial } from '../drawing/BrushPresets.js';
import { templateById } from '../objects/ObjectLibrary.js';

export class UndoStack {
  constructor({ strokeStore, spawner, sceneMgr }) {
    this.strokeStore = strokeStore;
    this.spawner = spawner;
    this.sceneMgr = sceneMgr;
    this.undo = [];     // {type:'addStroke', id} | {type:'addObject', id} | {type:'clear', strokes, objects}
    this.redo = [];     // {type:'strokeData', data} | {type:'objectData', data} | {type:'clearAgain'}
    this._syncHud();
  }

  push(cmd) {
    this.undo.push(cmd);
    this.redo.length = 0;
    this._syncHud();
  }

  _strokeData(entry) {
    entry.mesh.updateMatrix();
    return {
      points: entry.points,
      thicknesses: entry.thicknesses,
      brush: entry.brush,
      colorHex: entry.colorHex,
      radius: entry.radius,
      xf: entry.mesh.matrix.toArray(),   // where it was moved, turned or resized to
    };
  }

  _objectData(obj) {
    return {
      templateId: obj.userData.templateId,
      pos: obj.position.toArray(),
      quat: obj.quaternion.toArray(),
      scale: obj.scale.toArray(),
    };
  }

  _restoreStroke(d) {
    const pts3 = d.points.map(p => new THREE.Vector3(p[0], p[1], p[2]));
    if (pts3.length < 2) return null;
    const curve = new THREE.CatmullRomCurve3(pts3, false, 'catmullrom', 0.35);
    const geo = new THREE.TubeGeometry(curve, Math.max(8, pts3.length), d.radius, 6, false);
    const { material, bloom, decorate } = buildBrushMaterial(d.brush, d.colorHex);
    const mesh = new THREE.Mesh(geo, material);
    mesh.castShadow = castsShadow(material);
    if (bloom) this.sceneMgr.markBloom(mesh);
    if (d.xf) new THREE.Matrix4().fromArray(d.xf).decompose(mesh.position, mesh.quaternion, mesh.scale);
    AppState.stageGroup.add(mesh);
    if (decorate) decorate(mesh, { points: pts3, radius: d.radius }, this.sceneMgr);
    return this.strokeStore.add({
      id: null,
      points: d.points,
      thicknesses: d.thicknesses,
      brush: d.brush,
      colorHex: d.colorHex,
      radius: d.radius,
      mesh,
    });
  }

  _restoreObject(d) {
    const tmpl = templateById(d.templateId);
    const m = tmpl.build();
    m.position.fromArray(d.pos);
    m.quaternion.fromArray(d.quat);
    m.scale.fromArray(d.scale);
    m.userData.templateId = tmpl.id;
    m.userData.isSpatialObject = true;
    m.traverse(n => { if (n.isMesh) { n.castShadow = true; n.receiveShadow = true; } });
    AppState.stageGroup.add(m);
    this.spawner.objects.push(m);
    AppState.objectCount = this.spawner.objects.length;
    return m;
  }

  // Take everything off the stage in one go. Returns false when there was
  // nothing to take off.
  clearAll() {
    const strokes = this.strokeStore.strokes.map(s => this._strokeData(s));
    const objects = this.spawner.getObjects().map(o => this._objectData(o));
    if (!strokes.length && !objects.length) return false;
    this.strokeStore.clear();
    this.spawner.clearAll();
    // The earlier steps pointed at things that are gone now, so the clear is
    // the one step left to take back.
    this.undo = [{ type: 'clear', strokes, objects }];
    this.redo.length = 0;
    this._syncHud();
    return true;
  }

  do() {
    const cmd = this.undo.pop();
    if (!cmd) return;
    if (cmd.type === 'addStroke') {
      const entry = this.strokeStore.strokes.find(s => s.id === cmd.id);
      if (entry) {
        const data = this._strokeData(entry);
        this.strokeStore.removeById(entry.id);
        this.redo.push({ type: 'strokeData', data });
      }
    } else if (cmd.type === 'addObject') {
      const obj = this.spawner.getObjects().find(o => o.uuid === cmd.id);
      if (obj) {
        const data = this._objectData(obj);
        this.spawner.removeByUuid(obj.uuid);
        this.redo.push({ type: 'objectData', data });
      }
    } else if (cmd.type === 'clear') {
      for (const d of cmd.strokes) this._restoreStroke(d);
      for (const d of cmd.objects) this._restoreObject(d);
      this.redo.push({ type: 'clearAgain' });
    }
    this._syncHud();
  }

  redoCmd() {
    const cmd = this.redo.pop();
    if (!cmd) return;
    if (cmd.type === 'strokeData') {
      const entry = this._restoreStroke(cmd.data);
      if (entry) this.undo.push({ type: 'addStroke', id: entry.id });
    } else if (cmd.type === 'objectData') {
      const m = this._restoreObject(cmd.data);
      this.undo.push({ type: 'addObject', id: m.uuid });
    } else if (cmd.type === 'clearAgain') {
      this.clearAll();
    }
    this._syncHud();
  }

  _syncHud() {
    AppState.undoDepth = this.undo.length;
    AppState.redoDepth = this.redo.length;
  }
}
