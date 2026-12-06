/**
 * world-3d.js
 * Genuine Three.js WebGL 3D Execution Environment for CampaignIntel Learning Lab.
 * Provides first-person WASD + Space + Shift + Mouse (PointerLockControls),
 * Raycaster picking for both spherical nodes and curved 3D connections,
 * animated directional data particles, proximity highlighting, and Guided Journey.
 */

import * as THREE from "./vendor/three/three.module.js";
import { PointerLockControls } from "./vendor/three/PointerLockControls.js";
import { getWorldTopology } from "./world-topologies.js";

const LAYER_STYLE = {
  frontend: { color: 0x1d4ed8, emissive: 0x1e3a8a, ring: 0x60a5fa, radius: 1.05 },
  api:      { color: 0x0d9488, emissive: 0x115e59, ring: 0x5eead4, radius: 0.95 },
  backend:  { color: 0x15803d, emissive: 0x14532d, ring: 0x4ade80, radius: 1.1 },
  ml:       { color: 0x7c3aed, emissive: 0x4c1d95, ring: 0xc084fc, radius: 1.2 },
  db:       { color: 0xd97706, emissive: 0x78350f, ring: 0xfbbf24, radius: 1.08 }
};

const EDGE_COLOR = {
  http: 0x2563eb,
  call: 0x6366f1,
  response: 0x0d9488
};

export class LearningWorld3D {
  constructor(container, callbacks = {}) {
    this.container = container;
    this.callbacks = callbacks;

    this.scene = null;
    this.camera = null;
    this.renderer = null;
    this.controls = null;
    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();

    this.nodeEntries = [];
    this.connectionEntries = [];
    this.particles = [];
    this.worldGroup = new THREE.Group();

    this.keys = new Set();
    this.clock = new THREE.Clock();
    this.rafId = null;
    this.disposed = false;

    this.mode = "guided"; // 'guided' | 'free'
    this.journeyPlaying = false;
    this.activeStageIndex = 0;
    this.stageTimer = 0;
    this.stageDuration = 3.2;

    this.hoveredNode = null;
    this.hoveredConnection = null;
    this.selectedNode = null;
    this.proximityNode = null;

    this.topology = null;
    this.guidedTargetPos = new THREE.Vector3();
    this.guidedLookTarget = new THREE.Vector3();

    this._initScene();
    this._bindEvents();
    this._animate();
  }

  _initScene() {
    const width = this.container.clientWidth || window.innerWidth;
    const height = this.container.clientHeight || window.innerHeight;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xf4f6f9);
    this.scene.fog = new THREE.FogExp2(0xf4f6f9, 0.013);

    this.camera = new THREE.PerspectiveCamera(60, width / height, 0.1, 220);
    this.camera.position.set(0, 5.5, 20);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    this.renderer.setSize(width, height);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.className = "ll3d-canvas";
    this.renderer.domElement.id = "ll3d-webgl-canvas";
    this.container.appendChild(this.renderer.domElement);

    // Bright, clean, light-themed lighting
    const hemi = new THREE.HemisphereLight(0xffffff, 0xdbeafe, 1.25);
    hemi.position.set(0, 30, 0);
    this.scene.add(hemi);

    const dir = new THREE.DirectionalLight(0xffffff, 1.1);
    dir.position.set(18, 28, 16);
    dir.castShadow = true;
    dir.shadow.mapSize.width = 1024;
    dir.shadow.mapSize.height = 1024;
    dir.shadow.camera.near = 2;
    dir.shadow.camera.far = 80;
    const d = 26;
    dir.shadow.camera.left = -d;
    dir.shadow.camera.right = d;
    dir.shadow.camera.top = d;
    dir.shadow.camera.bottom = -d;
    this.scene.add(dir);

    // Subtle ivory floor + clean architectural grid
    const floorGeo = new THREE.PlaneGeometry(160, 160);
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0xeef2f6,
      roughness: 0.92,
      metalness: 0.02
    });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = 0;
    floor.receiveShadow = true;
    this.scene.add(floor);

    const grid = new THREE.GridHelper(90, 45, 0xcbd5e1, 0xe2e8f0);
    grid.position.y = 0.01;
    this.scene.add(grid);

    this.scene.add(this.worldGroup);

    // First-person pointer lock controller
    this.controls = new PointerLockControls(this.camera, this.renderer.domElement);
    this.controls.addEventListener("lock", () => {
      this.mode = "free";
      this.journeyPlaying = false;
      this.callbacks.onPointerLockChange?.(true);
      this.callbacks.onModeChange?.("free", this.journeyPlaying);
    });
    this.controls.addEventListener("unlock", () => {
      this.callbacks.onPointerLockChange?.(false);
    });
  }

  loadOperation(opId, { autoplay = true } = {}) {
    this._clearWorld();
    this.topology = getWorldTopology(opId);

    const { nodes, connections, cameraStart, lookAt } = this.topology;
    const nodeById = new Map();

    // Build real 3D spherical nodes
    nodes.forEach((nodeData, idx) => {
      const style = LAYER_STYLE[nodeData.layer] || LAYER_STYLE.frontend;
      const group = new THREE.Group();
      group.position.set(...nodeData.position);

      const sphereGeo = new THREE.SphereGeometry(style.radius, 32, 24);
      const sphereMat = new THREE.MeshStandardMaterial({
        color: style.color,
        emissive: style.emissive,
        emissiveIntensity: 0.14,
        roughness: 0.28,
        metalness: 0.25
      });
      const sphere = new THREE.Mesh(sphereGeo, sphereMat);
      sphere.castShadow = true;
      sphere.receiveShadow = true;
      group.add(sphere);

      // Distinct architectural ring per layer
      const ringGeo = new THREE.TorusGeometry(style.radius * 1.38, 0.045, 12, 48);
      const ringMat = new THREE.MeshStandardMaterial({
        color: style.ring,
        emissive: style.ring,
        emissiveIntensity: 0.25,
        roughness: 0.35
      });
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.rotation.x = Math.PI / 2.3;
      group.add(ring);

      let extraRing = null;
      if (nodeData.layer === "ml") {
        extraRing = new THREE.Mesh(
          new THREE.TorusGeometry(style.radius * 1.6, 0.035, 10, 48),
          ringMat.clone()
        );
        extraRing.rotation.y = Math.PI / 3;
        group.add(extraRing);
      }

      // Soft floor shadow/anchor marker directly beneath node
      const anchorGeo = new THREE.RingGeometry(0.35, 0.52, 24);
      const anchorMat = new THREE.MeshBasicMaterial({
        color: style.ring,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.45
      });
      const anchor = new THREE.Mesh(anchorGeo, anchorMat);
      anchor.rotation.x = -Math.PI / 2;
      anchor.position.set(0, -nodeData.position[1] + 0.02, 0);
      group.add(anchor);

      this.worldGroup.add(group);

      const labelEl = document.createElement("button");
      labelEl.type = "button";
      labelEl.className = "ll3d-node-label";
      labelEl.innerHTML = `<span class="ll3d-label-layer">${nodeData.layer.toUpperCase()}</span><span class="ll3d-label-text">${nodeData.subtitle.split("→")[0].trim()}</span>`;
      labelEl.addEventListener("click", (e) => {
        e.stopPropagation();
        this.selectNodeByIndex(idx);
      });
      this.container.appendChild(labelEl);

      const entry = {
        index: idx,
        data: nodeData,
        group,
        sphere,
        ring,
        extraRing,
        baseY: nodeData.position[1],
        labelEl
      };
      sphere.userData = { type: "node", entry };
      this.nodeEntries.push(entry);
      nodeById.set(nodeData.id, entry);
    });

    // Build curved 3D connections + directional travelling particles
    connections.forEach((conn) => {
      const fromEntry = nodeById.get(conn.from);
      const toEntry = nodeById.get(conn.to);
      if (!fromEntry || !toEntry) return;

      const p1 = fromEntry.group.position.clone();
      const p2 = toEntry.group.position.clone();
      const mid = p1.clone().add(p2).multiplyScalar(0.5);
      // Arch upwards (or downward gently for return arcs)
      mid.y += conn.kind === "response" ? -1.4 : 1.75;
      if (conn.id === "rev-e5") {
        mid.y += 2.2;
        mid.z += 2.0;
      }

      const curve = new THREE.CatmullRomCurve3([p1, mid, p2]);
      const tubeGeo = new THREE.TubeGeometry(curve, 40, 0.08, 10, false);
      const color = EDGE_COLOR[conn.kind] || 0x3b82f6;
      const tubeMat = new THREE.MeshStandardMaterial({
        color,
        emissive: color,
        emissiveIntensity: 0.12,
        transparent: true,
        opacity: 0.68,
        roughness: 0.4
      });
      const tube = new THREE.Mesh(tubeGeo, tubeMat);
      tube.userData = { type: "connection", connection: conn, curve };
      this.worldGroup.add(tube);

      const connEntry = { data: conn, curve, tube, color };
      this.connectionEntries.push(connEntry);

      // 3 animated particles per connection travelling from -> to
      for (let i = 0; i < 3; i += 1) {
        const pGeo = new THREE.SphereGeometry(0.14, 12, 12);
        const pMat = new THREE.MeshBasicMaterial({ color });
        const particle = new THREE.Mesh(pGeo, pMat);
        this.worldGroup.add(particle);
        this.particles.push({
          mesh: particle,
          curve,
          t: i / 3,
          speed: 0.24
        });
      }
    });

    // Position camera at operation start
    this.camera.position.set(...cameraStart);
    this.camera.lookAt(...lookAt);

    this.activeStageIndex = 0;
    this.stageTimer = 0;
    this.selectedNode = null;
    this.hoveredConnection = null;

    if (autoplay) {
      this.mode = "guided";
      this.journeyPlaying = true;
      this._focusStage(0);
    } else {
      this.mode = "free";
      this.journeyPlaying = false;
    }

    this.callbacks.onTopologyLoaded?.(this.topology);
    this.callbacks.onModeChange?.(this.mode, this.journeyPlaying);
  }

  _clearWorld() {
    this.nodeEntries.forEach((n) => n.labelEl?.remove());
    this.nodeEntries = [];
    this.connectionEntries = [];
    this.particles = [];
    while (this.worldGroup.children.length > 0) {
      const child = this.worldGroup.children[0];
      this.worldGroup.remove(child);
    }
  }

  _focusStage(index) {
    if (!this.nodeEntries.length) return;
    const clamped = Math.max(0, Math.min(this.nodeEntries.length - 1, index));
    this.activeStageIndex = clamped;
    const target = this.nodeEntries[clamped];
    const pos = target.group.position;

    // Stand slightly in front and slightly above the target node
    this.guidedLookTarget.copy(pos);
    const offset = new THREE.Vector3(0, 1.35, 6.2);
    this.guidedTargetPos.copy(pos).add(offset);

    this.callbacks.onStageChange?.(clamped, target.data, this.nodeEntries.length);
  }

  setMode(mode) {
    this.mode = mode === "free" ? "free" : "guided";
    if (this.mode === "free") {
      this.journeyPlaying = false;
    }
    this.callbacks.onModeChange?.(this.mode, this.journeyPlaying);
  }

  playJourney() {
    this.mode = "guided";
    this.journeyPlaying = true;
    this.stageTimer = 0;
    this._focusStage(this.activeStageIndex);
    this.callbacks.onModeChange?.(this.mode, this.journeyPlaying);
  }

  pauseJourney() {
    this.journeyPlaying = false;
    this.callbacks.onModeChange?.(this.mode, this.journeyPlaying);
  }

  replayJourney() {
    this.activeStageIndex = 0;
    this.playJourney();
  }

  prevStage() {
    this.mode = "guided";
    this.journeyPlaying = false;
    this._focusStage(this.activeStageIndex - 1);
    this.callbacks.onModeChange?.(this.mode, this.journeyPlaying);
  }

  nextStage() {
    this.mode = "guided";
    this.journeyPlaying = false;
    this._focusStage(this.activeStageIndex + 1);
    this.callbacks.onModeChange?.(this.mode, this.journeyPlaying);
  }

  lockPointer() {
    this.controls.lock();
  }

  unlockPointer() {
    if (this.controls.isLocked) {
      this.controls.unlock();
    }
  }

  selectNodeByIndex(index) {
    const entry = this.nodeEntries[index];
    if (!entry) return;
    this.selectedNode = entry;
    this.activeStageIndex = index;
    const outgoing = this.topology.connections.filter((c) => c.from === entry.data.id);
    this.callbacks.onNodeSelect?.(entry.data, outgoing);
  }

  _interactFrontNode() {
    const candidate = this.hoveredNode || this.proximityNode || this.nodeEntries[this.activeStageIndex];
    if (!candidate) return;
    if (this.controls.isLocked) {
      this.controls.unlock();
    }
    this.selectNodeByIndex(candidate.index);
  }

  _bindEvents() {
    this._onResize = () => {
      if (this.disposed) return;
      const w = this.container.clientWidth || window.innerWidth;
      const h = this.container.clientHeight || window.innerHeight;
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h);
    };
    window.addEventListener("resize", this._onResize);

    this._onKeyDown = (e) => {
      if (this.disposed) return;
      if (e.target && ["INPUT", "TEXTAREA", "SELECT"].includes(e.target.tagName)) return;

      const code = e.code;
      if (["KeyW", "KeyA", "KeyS", "KeyD", "Space", "ShiftLeft", "ShiftRight"].includes(code)) {
        this.keys.add(code);
        if (this.mode === "guided") {
          this.setMode("free");
        }
      }
      if (code === "KeyE") {
        this._interactFrontNode();
      }
    };
    window.addEventListener("keydown", this._onKeyDown);

    this._onKeyUp = (e) => {
      this.keys.delete(e.code);
    };
    window.addEventListener("keyup", this._onKeyUp);

    this._onPointerMove = (e) => {
      if (this.controls.isLocked) return;
      const rect = this.renderer.domElement.getBoundingClientRect();
      this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    };
    this.renderer.domElement.addEventListener("pointermove", this._onPointerMove);

    this._onClick = (e) => {
      if (this.controls.isLocked) {
        this._interactFrontNode();
        return;
      }

      const rect = this.renderer.domElement.getBoundingClientRect();
      this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      this.raycaster.setFromCamera(this.pointer, this.camera);

      const nodeHits = this.raycaster.intersectObjects(this.nodeEntries.map((n) => n.sphere));
      if (nodeHits.length > 0) {
        const entry = nodeHits[0].object.userData.entry;
        this.selectNodeByIndex(entry.index);
        return;
      }

      const edgeHits = this.raycaster.intersectObjects(this.connectionEntries.map((c) => c.tube));
      if (edgeHits.length > 0) {
        const conn = edgeHits[0].object.userData.connection;
        this.callbacks.onConnectionSelect?.(conn);
        return;
      }
    };
    this.renderer.domElement.addEventListener("click", this._onClick);
  }

  _updateMovement(dt) {
    if (this.mode === "guided") {
      if (this.journeyPlaying && this.nodeEntries.length > 0) {
        this.stageTimer += dt;
        if (this.stageTimer >= this.stageDuration) {
          this.stageTimer = 0;
          if (this.activeStageIndex < this.nodeEntries.length - 1) {
            this._focusStage(this.activeStageIndex + 1);
          } else {
            this.journeyPlaying = false;
            this.callbacks.onModeChange?.(this.mode, this.journeyPlaying);
          }
        }
      }
      this.camera.position.lerp(this.guidedTargetPos, Math.min(1, dt * 3.2));
      this.camera.lookAt(this.guidedLookTarget);
      return;
    }

    // Free Explore first-person movement (WASD + Space + Shift)
    const speed = (this.keys.has("ShiftLeft") || this.keys.has("ShiftRight")) ? 16 : 8.5;
    const forward = new THREE.Vector3();
    this.camera.getWorldDirection(forward);
    forward.y = 0;
    if (forward.lengthSq() > 0) forward.normalize();

    const right = new THREE.Vector3().crossVectors(forward, new THREE.Vector3(0, 1, 0)).normalize();

    if (this.keys.has("KeyW")) this.camera.position.addScaledVector(forward, speed * dt);
    if (this.keys.has("KeyS")) this.camera.position.addScaledVector(forward, -speed * dt);
    if (this.keys.has("KeyA")) this.camera.position.addScaledVector(right, -speed * dt);
    if (this.keys.has("KeyD")) this.camera.position.addScaledVector(right, speed * dt);
    if (this.keys.has("Space")) this.camera.position.y += speed * 0.75 * dt;

    // Keep camera above floor
    if (this.camera.position.y < 1.3) this.camera.position.y = 1.3;
  }

  _updateHoverAndProximity(elapsed) {
    // Raycast from center if pointer-locked, otherwise from mouse pointer
    const coords = this.controls.isLocked ? new THREE.Vector2(0, 0) : this.pointer;
    this.raycaster.setFromCamera(coords, this.camera);

    const nodeHits = this.raycaster.intersectObjects(this.nodeEntries.map((n) => n.sphere));
    this.hoveredNode = nodeHits.length > 0 ? nodeHits[0].object.userData.entry : null;

    const edgeHits = !this.hoveredNode
      ? this.raycaster.intersectObjects(this.connectionEntries.map((c) => c.tube))
      : [];
    this.hoveredConnection = edgeHits.length > 0 ? edgeHits[0].object.userData : null;

    // Proximity check (< 7.5 units)
    let closest = null;
    let closestDist = 7.5;
    this.nodeEntries.forEach((n) => {
      const dist = this.camera.position.distanceTo(n.group.position);
      if (dist < closestDist) {
        closestDist = dist;
        closest = n;
      }
    });

    if (closest !== this.proximityNode) {
      this.proximityNode = closest;
      if (closest) {
        const outgoing = this.topology.connections.filter((c) => c.from === closest.data.id);
        this.callbacks.onProximityChange?.(closest.data, outgoing);
      } else {
        this.callbacks.onProximityChange?.(null, []);
      }
    }

    // Animate spheres, rings & project floating labels
    const width = this.container.clientWidth || window.innerWidth;
    const height = this.container.clientHeight || window.innerHeight;

    this.nodeEntries.forEach((entry, idx) => {
      const isHighlighted =
        entry === this.hoveredNode ||
        entry === this.proximityNode ||
        entry === this.selectedNode ||
        (this.mode === "guided" && idx === this.activeStageIndex);

      entry.group.position.y = entry.baseY + Math.sin(elapsed * 1.4 + idx) * 0.14;
      entry.ring.rotation.z += 0.008;
      if (entry.extraRing) entry.extraRing.rotation.x += 0.01;

      const targetScale = isHighlighted ? 1.18 : 1.0;
      entry.group.scale.lerp(new THREE.Vector3(targetScale, targetScale, targetScale), 0.12);
      entry.sphere.material.emissiveIntensity = isHighlighted ? 0.42 : 0.14;

      // Project 3D position to 2D label coordinates
      const proj = entry.group.position.clone();
      proj.y += 1.6;
      proj.project(this.camera);

      if (proj.z > 1) {
        entry.labelEl.style.display = "none";
      } else {
        entry.labelEl.style.display = "flex";
        const x = (proj.x * 0.5 + 0.5) * width;
        const y = (-proj.y * 0.5 + 0.5) * height;
        entry.labelEl.style.transform = `translate(-50%, -100%) translate(${x}px, ${y}px)`;
        entry.labelEl.classList.toggle("is-active", isHighlighted);
      }
    });

    // Highlight hovered connection
    this.connectionEntries.forEach((ce) => {
      const isHovered = this.hoveredConnection && this.hoveredConnection.connection.id === ce.data.id;
      ce.tube.material.opacity = isHovered ? 0.98 : 0.68;
      ce.tube.material.emissiveIntensity = isHovered ? 0.45 : 0.12;
    });

    this.renderer.domElement.style.cursor = (this.hoveredNode || this.hoveredConnection) ? "pointer" : "grab";
  }

  _updateParticles(dt) {
    this.particles.forEach((p) => {
      p.t = (p.t + p.speed * dt) % 1;
      const pos = p.curve.getPointAt(p.t);
      p.mesh.position.copy(pos);
    });
  }

  _animate() {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(() => this._animate());
    const dt = Math.min(0.05, this.clock.getDelta());
    const elapsed = this.clock.elapsedTime;

    this._updateMovement(dt);
    this._updateHoverAndProximity(elapsed);
    this._updateParticles(dt);
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    this.disposed = true;
    if (this.rafId) cancelAnimationFrame(this.rafId);
    window.removeEventListener("resize", this._onResize);
    window.removeEventListener("keydown", this._onKeyDown);
    window.removeEventListener("keyup", this._onKeyUp);
    this.renderer.domElement.removeEventListener("pointermove", this._onPointerMove);
    this.renderer.domElement.removeEventListener("click", this._onClick);
    this._clearWorld();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
