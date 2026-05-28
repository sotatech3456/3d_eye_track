const worldCanvas = document.getElementById("world");
const video = document.getElementById("webcam");
const debugCanvas = document.getElementById("debugCanvas");
const debugCtx = debugCanvas.getContext("2d");
const reticle = document.getElementById("reticle");
const directionText = document.getElementById("direction");
const depthText = document.getElementById("depth");
const reachStatusText = document.getElementById("reachStatus");
const startButton = document.getElementById("startButton");

const THREE_VERSION = "0.165.0";
const THREE_URL =
  `https://cdn.jsdelivr.net/npm/three@${THREE_VERSION}/build/three.module.js`;

const MEDIAPIPE_VERSION = "0.10.21";
const TASKS_VISION_URL =
  `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MEDIAPIPE_VERSION}`;
const MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/latest/face_landmarker.task";

const TRACK_WIDTH = 960;
const TRACK_HEIGHT = 540;
const BASE_REACH_DISTANCE = 9.6;
const MAX_REACH_DISTANCE = 11.4;

debugCanvas.width = TRACK_WIDTH;
debugCanvas.height = TRACK_HEIGHT;

let THREE;
let renderer;
let scene;
let camera;
let raycaster;
let clock;
let smoothPointer;
let targetPointer;
let reachBeam;
let reachCursor;
let touchHalo;
let handAnchor;
let interactiveMeshes = [];
let targetGroups = [];
let worldReady = false;
let currentReachDistance = BASE_REACH_DISTANCE;

let faceLandmarker;
let running = false;
let lastVideoTime = -1;
let cameraStream;
let smoothX = TRACK_WIDTH / 2;
let smoothY = TRACK_HEIGHT / 2;

function setStatus(message) {
  directionText.textContent = message;
}

function setReachStatus(message) {
  reachStatusText.textContent = message;
}

function setDepth(value) {
  depthText.textContent = value;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

async function setupWorld() {
  if (worldReady) return;

  THREE = await import(THREE_URL);
  clock = new THREE.Clock();
  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x08090d);
  scene.fog = new THREE.Fog(0x08090d, 9, 28);

  camera = new THREE.PerspectiveCamera(52, 1, 0.1, 60);
  camera.position.set(0, 1.15, 6.6);
  camera.lookAt(0, 0.45, -7.5);
  scene.add(camera);

  renderer = new THREE.WebGLRenderer({
    canvas: worldCanvas,
    antialias: true,
    alpha: false
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  raycaster = new THREE.Raycaster();
  smoothPointer = new THREE.Vector2(0, 0);
  targetPointer = new THREE.Vector2(0, 0);

  createLights();
  createRoom();
  createTargets();
  createReachHand();

  window.addEventListener("resize", resizeWorld);
  resizeWorld();

  worldReady = true;
  animateWorld();
}

function createLights() {
  scene.add(new THREE.HemisphereLight(0x9ee7ff, 0x1a1016, 1.9));

  const key = new THREE.DirectionalLight(0xfff0c6, 2.2);
  key.position.set(-3.8, 5.8, 3.2);
  scene.add(key);

  const reachLight = new THREE.PointLight(0x56d6c4, 16, 16, 1.8);
  reachLight.position.set(0, 1.2, 1.8);
  scene.add(reachLight);
}

function createRoom() {
  const floorMaterial = new THREE.MeshStandardMaterial({
    color: 0x171a1f,
    roughness: 0.72,
    metalness: 0.12
  });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(26, 42), floorMaterial);
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(0, -1.18, -9);
  scene.add(floor);

  const grid = new THREE.GridHelper(26, 26, 0xf1c644, 0x30384a);
  grid.position.set(0, -1.16, -9);
  scene.add(grid);

  const frameMaterial = new THREE.LineBasicMaterial({
    color: 0x56d6c4,
    transparent: true,
    opacity: 0.34
  });

  for (let i = 0; i < 13; i += 1) {
    const z = -2.5 - i * 1.52;
    const width = 3.6 + i * 0.26;
    const top = 2.15 + i * 0.06;
    const bottom = -1.12;
    const points = [
      new THREE.Vector3(-width, bottom, z),
      new THREE.Vector3(width, bottom, z),
      new THREE.Vector3(width, top, z),
      new THREE.Vector3(-width, top, z),
      new THREE.Vector3(-width, bottom, z)
    ];
    const frame = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(points),
      frameMaterial.clone()
    );
    frame.material.opacity = 0.38 - i * 0.018;
    scene.add(frame);
  }

  const starGeometry = new THREE.BufferGeometry();
  const starPositions = [];
  for (let i = 0; i < 160; i += 1) {
    starPositions.push(
      (Math.random() - 0.5) * 20,
      Math.random() * 6 - 0.7,
      -4 - Math.random() * 23
    );
  }
  starGeometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(starPositions, 3)
  );
  const stars = new THREE.Points(
    starGeometry,
    new THREE.PointsMaterial({
      color: 0xf6f3ea,
      size: 0.035,
      transparent: true,
      opacity: 0.48
    })
  );
  scene.add(stars);
}

function createTargets() {
  const specs = [
    { x: -1.7, y: 0.0, z: -3.9, color: 0xf05d5e, shape: "box", scale: 0.72 },
    { x: 1.55, y: 0.45, z: -4.8, color: 0x56d6c4, shape: "ico", scale: 0.78 },
    { x: -0.2, y: 1.2, z: -5.9, color: 0xf1c644, shape: "knot", scale: 0.52 },
    { x: 2.35, y: -0.28, z: -7.2, color: 0x7c83ff, shape: "dodeca", scale: 0.7 },
    { x: -2.55, y: 0.75, z: -8.2, color: 0xff8f3d, shape: "ico", scale: 0.7 },
    { x: 0.8, y: 0.1, z: -9.6, color: 0x8fd36b, shape: "box", scale: 0.66 }
  ];

  for (const spec of specs) {
    const group = new THREE.Group();
    group.position.set(spec.x, spec.y, spec.z);
    group.userData.basePosition = group.position.clone();
    group.userData.phase = Math.random() * Math.PI * 2;

    const material = new THREE.MeshStandardMaterial({
      color: spec.color,
      emissive: spec.color,
      emissiveIntensity: 0.08,
      roughness: 0.34,
      metalness: 0.38
    });

    const mesh = new THREE.Mesh(createTargetGeometry(spec.shape), material);
    mesh.scale.setScalar(spec.scale);
    mesh.userData.group = group;
    mesh.userData.baseScale = spec.scale;
    mesh.userData.hover = 0;
    group.add(mesh);

    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(spec.scale * 0.82, 0.012, 10, 64),
      new THREE.MeshBasicMaterial({
        color: spec.color,
        transparent: true,
        opacity: 0.45
      })
    );
    ring.userData.baseScale = spec.scale;
    group.add(ring);

    scene.add(group);
    interactiveMeshes.push(mesh);
    targetGroups.push(group);
  }

  const farMaterial = new THREE.MeshBasicMaterial({
    color: 0x27304b,
    wireframe: true,
    transparent: true,
    opacity: 0.28
  });

  for (let i = 0; i < 9; i += 1) {
    const ghost = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.38 + Math.random() * 0.45),
      farMaterial
    );
    ghost.position.set(
      (Math.random() - 0.5) * 9,
      Math.random() * 2.8 - 0.3,
      -11 - Math.random() * 13
    );
    ghost.rotation.set(Math.random(), Math.random(), Math.random());
    scene.add(ghost);
  }
}

function createTargetGeometry(shape) {
  if (shape === "box") {
    return new THREE.BoxGeometry(1, 1, 1);
  }

  if (shape === "knot") {
    return new THREE.TorusKnotGeometry(0.52, 0.17, 96, 12);
  }

  if (shape === "dodeca") {
    return new THREE.DodecahedronGeometry(0.72, 0);
  }

  return new THREE.IcosahedronGeometry(0.74, 1);
}

function createReachHand() {
  const handMaterial = new THREE.MeshStandardMaterial({
    color: 0xf6d6bd,
    emissive: 0x50352b,
    emissiveIntensity: 0.18,
    roughness: 0.46
  });

  handAnchor = new THREE.Group();
  handAnchor.position.set(0.34, -0.62, -1.18);
  camera.add(handAnchor);

  const palm = new THREE.Mesh(new THREE.SphereGeometry(0.13, 24, 16), handMaterial);
  palm.scale.set(1.15, 0.8, 1);
  handAnchor.add(palm);

  for (let i = 0; i < 4; i += 1) {
    const finger = new THREE.Mesh(
      new THREE.CylinderGeometry(0.018, 0.025, 0.28, 10),
      handMaterial
    );
    finger.rotation.x = Math.PI / 2;
    finger.position.set(-0.07 + i * 0.045, 0.045, -0.18);
    handAnchor.add(finger);
  }

  const positions = new Float32Array(6);
  const beamGeometry = new THREE.BufferGeometry();
  beamGeometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));

  reachBeam = new THREE.Line(
    beamGeometry,
    new THREE.LineBasicMaterial({
      color: 0x56d6c4,
      transparent: true,
      opacity: 0.9
    })
  );
  reachBeam.frustumCulled = false;
  scene.add(reachBeam);

  reachCursor = new THREE.Mesh(
    new THREE.SphereGeometry(0.095, 24, 16),
    new THREE.MeshBasicMaterial({ color: 0x56d6c4 })
  );
  scene.add(reachCursor);

  touchHalo = new THREE.Mesh(
    new THREE.TorusGeometry(0.3, 0.014, 10, 72),
    new THREE.MeshBasicMaterial({
      color: 0xf1c644,
      transparent: true,
      opacity: 0.86
    })
  );
  touchHalo.visible = false;
  scene.add(touchHalo);
}

function resizeWorld() {
  const width = window.innerWidth;
  const height = window.innerHeight;

  renderer.setSize(width, height, false);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
}

function animateWorld() {
  requestAnimationFrame(animateWorld);

  const elapsed = clock.getElapsedTime();
  smoothPointer.lerp(targetPointer, 0.13);
  updateReticle();
  updateTargets(elapsed);
  updateReach();

  renderer.render(scene, camera);
}

function updateReticle() {
  const x = (smoothPointer.x * 0.5 + 0.5) * 100;
  const y = (-smoothPointer.y * 0.5 + 0.5) * 100;
  reticle.style.left = `${clamp(x, 4, 96)}%`;
  reticle.style.top = `${clamp(y, 5, 95)}%`;
}

function updateTargets(elapsed) {
  for (const group of targetGroups) {
    const phase = group.userData.phase;
    group.position.y =
      group.userData.basePosition.y + Math.sin(elapsed * 1.4 + phase) * 0.09;

    for (const child of group.children) {
      child.rotation.x += 0.004 + child.userData.hover * 0.006;
      child.rotation.y += 0.007 + child.userData.hover * 0.01;
    }
  }
}

function updateReach() {
  raycaster.setFromCamera(smoothPointer, camera);

  const handOrigin = handAnchor.getWorldPosition(new THREE.Vector3());
  const rayOrigin = raycaster.ray.origin;
  const rayDirection = raycaster.ray.direction;
  const reachLimit = rayOrigin
    .clone()
    .addScaledVector(rayDirection, currentReachDistance);

  const hits = raycaster.intersectObjects(interactiveMeshes, false);
  const nearestHit = hits[0];
  const touched = nearestHit && nearestHit.distance <= currentReachDistance;
  const endpoint = touched ? nearestHit.point : reachLimit;

  updateBeam(handOrigin, endpoint, touched);
  updateTouchState(nearestHit, touched, endpoint);

  if (!running) {
    setDepth("--");
    return;
  }

  const depth = nearestHit
    ? Math.min(nearestHit.distance, currentReachDistance)
    : currentReachDistance;
  setDepth(`${depth.toFixed(1)} m`);

  if (touched) {
    setReachStatus("触れている");
  } else if (nearestHit) {
    setReachStatus("届かない");
  } else {
    setReachStatus("伸ばしている");
  }
}

function updateBeam(start, end, active) {
  const position = reachBeam.geometry.attributes.position;
  position.setXYZ(0, start.x, start.y, start.z);
  position.setXYZ(1, end.x, 4+ end.y, end.z);
  position.needsUpdate = true;

  reachBeam.material.color.setHex(active ? 0xf1c644 : 0x56d6c4);
  reachCursor.material.color.setHex(active ? 0xf1c644 : 0x56d6c4);
  reachCursor.position.copy(end);
  reachCursor.scale.setScalar(active ? 1.35 : 1);
}

function updateTouchState(hit, touched, endpoint) {
  const hitMesh = touched ? hit.object : undefined;

  for (const mesh of interactiveMeshes) {
    const nextHover = mesh === hitMesh ? 1 : 0;
    mesh.userData.hover = THREE.MathUtils.lerp(mesh.userData.hover, nextHover, 0.18);
    const scale = mesh.userData.baseScale * (1 + mesh.userData.hover * 0.22);
    mesh.scale.setScalar(scale);
    mesh.material.emissiveIntensity = 0.08 + mesh.userData.hover * 0.62;
  }

  touchHalo.visible = Boolean(touched);
  if (touched) {
    touchHalo.position.copy(endpoint);
    touchHalo.lookAt(camera.position);
    touchHalo.scale.setScalar(1 + Math.sin(clock.elapsedTime * 8) * 0.08);
  }
}

async function setupFaceLandmarker() {
  if (faceLandmarker) return;

  const {
    FaceLandmarker,
    FilesetResolver
  } = await import(TASKS_VISION_URL);

  const vision = await FilesetResolver.forVisionTasks(
    `${TASKS_VISION_URL}/wasm`
  );

  try {
    faceLandmarker = await createFaceLandmarker(FaceLandmarker, vision, "GPU");
  } catch (error) {
    console.warn("GPU delegate failed. Falling back to CPU.", error);
    faceLandmarker = await createFaceLandmarker(FaceLandmarker, vision, "CPU");
  }
}

function createFaceLandmarker(FaceLandmarker, vision, delegate) {
  return FaceLandmarker.createFromOptions(vision, {
    baseOptions: {
      modelAssetPath: MODEL_URL,
      delegate
    },
    runningMode: "VIDEO",
    numFaces: 1,
    outputFaceBlendshapes: false,
    outputFacialTransformationMatrixes: false
  });
}

async function startCamera() {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error(
      "このブラウザではカメラを使えません。localhost か HTTPS で開いてください。"
    );
  }

  cameraStream = await navigator.mediaDevices.getUserMedia({
    video: {
      width: TRACK_WIDTH,
      height: TRACK_HEIGHT
    },
    audio: false
  });

  video.srcObject = cameraStream;
  await video.play();
  await waitForVideo();
}

function waitForVideo() {
  if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
    return Promise.resolve();
  }

  return new Promise((resolve, reject) => {
    video.addEventListener("loadeddata", resolve, { once: true });
    video.addEventListener("canplay", resolve, { once: true });
    video.addEventListener("error", () => {
      reject(new Error("カメラ映像を読み込めませんでした。"));
    }, { once: true });
  });
}

function stopCamera() {
  if (!cameraStream) return;

  for (const track of cameraStream.getTracks()) {
    track.stop();
  }

  cameraStream = undefined;
  video.srcObject = null;
}

function midpoint(a, b) {
  return {
    x: (a.x + b.x) / 2,
    y: (a.y + b.y) / 2
  };
}

function distance2d(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function estimateGaze(landmarks) {
  const leftOuter = landmarks[33];
  const leftInner = landmarks[133];
  const rightOuter = landmarks[362];
  const rightInner = landmarks[263];
  const nose = landmarks[1];

  const leftEyeCenter = midpoint(leftOuter, leftInner);
  const rightEyeCenter = midpoint(rightOuter, rightInner);
  const eyeCenter = {
    x: (leftEyeCenter.x + rightEyeCenter.x) / 2,
    y: (leftEyeCenter.y + rightEyeCenter.y) / 2
  };

  const faceYaw = nose.x - eyeCenter.x;
  const facePitch = nose.y - eyeCenter.y;
  const eyeSpan = distance2d(leftEyeCenter, rightEyeCenter);

  const gazeX = clamp(TRACK_WIDTH / 2 + faceYaw * 4300, 0, TRACK_WIDTH);
  const gazeY = clamp(TRACK_HEIGHT / 2 + facePitch * 3300, 0, TRACK_HEIGHT);
  const reachFromFace = clamp(
    BASE_REACH_DISTANCE + (eyeSpan - 0.2) * 18,
    BASE_REACH_DISTANCE - 1.2,
    MAX_REACH_DISTANCE
  );

  return {
    x: gazeX,
    y: gazeY,
    yaw: faceYaw,
    pitch: facePitch,
    reachDistance: reachFromFace
  };
}

function getDirection(yaw, pitch) {
  const xThreshold = 0.012;
  const yThreshold = 0.018;

  let horizontal = "中央";
  let vertical = "中央";

  if (yaw > xThreshold) horizontal = "右";
  if (yaw < -xThreshold) horizontal = "左";

  if (pitch > yThreshold) vertical = "下";
  if (pitch < -yThreshold) vertical = "上";

  if (horizontal === "中央" && vertical === "中央") {
    return "正面";
  }

  return `${vertical} ${horizontal}`;
}

async function predictLoop() {
  if (!running || !faceLandmarker) return;

  if (video.currentTime !== lastVideoTime) {
    lastVideoTime = video.currentTime;

    try {
      const results = faceLandmarker.detectForVideo(
        video,
        performance.now()
      );

      debugCtx.clearRect(0, 0, TRACK_WIDTH, TRACK_HEIGHT);

      if (results.faceLandmarks && results.faceLandmarks.length > 0) {
        const landmarks = results.faceLandmarks[0];
        const gaze = estimateGaze(landmarks);

        drawFacePoints(landmarks);
        updateGazePointer(gaze);
        setStatus(getDirection(gaze.yaw, gaze.pitch));
      } else {
        setStatus("顔待ち");
        setReachStatus("待機");
      }
    } catch (error) {
      console.error(error);
      running = false;
      startButton.disabled = false;
      startButton.textContent = "Retry";
      setStatus(`エラー: ${getErrorMessage(error)}`);
      return;
    }
  }

  requestAnimationFrame(predictLoop);
}

function updateGazePointer(gaze) {
  smoothX = smoothX * 0.82 + gaze.x * 0.18;
  smoothY = smoothY * 0.82 + gaze.y * 0.18;
  currentReachDistance =
    currentReachDistance * 0.9 + gaze.reachDistance * 0.1;

  const pointerX = (smoothX / TRACK_WIDTH) * 2 - 1;
  const pointerY = -(smoothY / TRACK_HEIGHT) * 2 + 1;
  targetPointer.set(
    clamp(pointerX, -0.92, 0.92),
    clamp(pointerY, -0.86, 0.86)
  );
}

function drawFacePoints(landmarks) {
  debugCtx.fillStyle = "rgba(86, 214, 196, 0.9)";

  const importantPoints = [
    33, 133, 159, 145,
    362, 263, 386, 374,
    1
  ];

  for (const index of importantPoints) {
    const p = landmarks[index];
    const x = p.x * TRACK_WIDTH;
    const y = p.y * TRACK_HEIGHT;

    debugCtx.beginPath();
    debugCtx.arc(x, y, 4, 0, Math.PI * 2);
    debugCtx.fill();
  }
}

function getErrorMessage(error) {
  if (error.name === "NotAllowedError") {
    return "カメラ権限が拒否されています。ブラウザのサイト設定でカメラを許可してください。";
  }

  if (error.name === "NotFoundError") {
    return "カメラが見つかりません。接続されているか確認してください。";
  }

  if (error.name === "NotReadableError") {
    return "カメラを開けません。他のアプリがカメラを使用していないか確認してください。";
  }

  if (error.name === "SecurityError") {
    return "カメラは localhost または HTTPS で開いたページからのみ使えます。";
  }

  return error.message || "起動に失敗しました。";
}

startButton.addEventListener("click", async () => {
  startButton.disabled = true;
  startButton.textContent = "Starting...";

  try {
    await setupWorld();

    setStatus("カメラ権限を確認中...");
    setReachStatus("準備中");
    await startCamera();

    setStatus("顔検出モデルを読み込み中...");
    startButton.textContent = "Loading model...";
    await setupFaceLandmarker();

    running = true;
    setStatus("顔待ち");
    setReachStatus("伸ばしている");
    startButton.textContent = "Running";
    
    predictLoop();
  } catch (error) {
    console.error(error);
    running = false;
    stopCamera();

    setStatus(`エラー: ${getErrorMessage(error)}`);
    setReachStatus("停止");
    startButton.disabled = false;
    startButton.textContent = "Retry";
  }
});

async function boot() {
  startButton.disabled = true;
  setStatus("3D準備中...");

  try {
    await setupWorld();
    setStatus("未開始");
    setReachStatus("待機");
    startButton.disabled = false;
    startButton.textContent = "Start Camera";
  } catch (error) {
    console.error(error);
    setStatus(`エラー: ${getErrorMessage(error)}`);
    setReachStatus("停止");
    startButton.disabled = false;
    startButton.textContent = "Retry";
  }
}

boot();
