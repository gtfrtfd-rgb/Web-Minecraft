// Sky dome, sun, moon, stars and clouds with a simple day cycle.

import * as THREE from 'three';
import { fogRange } from '../game/config.ts';

const TEX = 'assets/minecraft/textures/environment/';

function loadTexture(path: string): Promise<THREE.Texture | null> {
  return new Promise((resolve) => {
    new THREE.TextureLoader().load(
      path,
      (texture) => {
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.magFilter = THREE.NearestFilter;
        texture.minFilter = THREE.NearestFilter;
        texture.generateMipmaps = false;
        resolve(texture);
      },
      undefined,
      () => resolve(null),
    );
  });
}

// Vanilla moon sprites are fully opaque; the dark backdrop becomes a black
// square around the disc. Drop near-black pixels so only the disc renders.
const MOON_BLACK_CUTOFF = 40;

function maskMoonTexture(texture: THREE.Texture | null): THREE.Texture | null {
  const image = texture?.image as HTMLImageElement | HTMLCanvasElement | undefined;
  if (!image || typeof document === 'undefined') return texture;
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return texture;
  ctx.drawImage(image, 0, 0);
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const data = pixels.data;
  for (let i = 0; i < data.length; i += 4) {
    const brightest = Math.max(data[i], data[i + 1], data[i + 2]);
    if (brightest <= MOON_BLACK_CUTOFF) data[i + 3] = 0;
  }
  ctx.putImageData(pixels, 0, 0);
  const masked = new THREE.CanvasTexture(canvas);
  masked.colorSpace = THREE.SRGBColorSpace;
  masked.magFilter = THREE.NearestFilter;
  masked.minFilter = THREE.NearestFilter;
  masked.generateMipmaps = false;
  return masked;
}

const NIGHT_TOP = new THREE.Color(0x05070f);
const NIGHT_BOTTOM = new THREE.Color(0x0d1526);
const DAY_TOP = new THREE.Color(0x4a86ff);
const DAY_BOTTOM = new THREE.Color(0xc2e0ff);
const DUSK_TOP = new THREE.Color(0x2b3d77);
const DUSK_BOTTOM = new THREE.Color(0xff9a5a);
const UNDERWATER = new THREE.Color(0x1c4f7a);

export class SkySystem {
  readonly scene: THREE.Scene;
  renderDistanceChunks: number;
  time: number;
  readonly cycleDuration: number;
  light: number;
  underwater: boolean;
  readonly sunDir: THREE.Vector3;
  readonly group: THREE.Group;
  readonly skyMaterial: THREE.ShaderMaterial;
  readonly dome: THREE.Mesh;
  readonly fog: THREE.Fog;
  readonly surfaceBackground: THREE.Color;
  stars: THREE.Points | null;
  starMaterial: THREE.PointsMaterial | null = null;
  sunSprite: THREE.Sprite | null;
  moonSprite: THREE.Sprite | null;
  clouds: THREE.Mesh | null;
  cloudMaterial: THREE.MeshBasicMaterial | null = null;
  cloudTexture: THREE.Texture | null = null;

  constructor(scene: THREE.Scene, renderDistanceChunks = 6) {
    this.scene = scene;
    this.renderDistanceChunks = renderDistanceChunks;
    this.time = 0.32;
    this.cycleDuration = 900;
    this.light = 1;
    this.underwater = false;
    this.sunDir = new THREE.Vector3(0, 1, 0);

    this.group = new THREE.Group();
    scene.add(this.group);

    this.skyMaterial = new THREE.ShaderMaterial({
      uniforms: {
        topColor: { value: new THREE.Color(DAY_TOP) },
        bottomColor: { value: new THREE.Color(DAY_BOTTOM) },
        offset: { value: 12 },
        exponent: { value: 0.7 },
      },
      vertexShader: `
        varying vec3 vWorldPosition;
        void main() {
          vec4 worldPosition = modelMatrix * vec4(position, 1.0);
          vWorldPosition = worldPosition.xyz;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 topColor;
        uniform vec3 bottomColor;
        uniform float offset;
        uniform float exponent;
        varying vec3 vWorldPosition;
        void main() {
          float h = normalize(vWorldPosition + vec3(0.0, offset, 0.0)).y;
          float f = pow(max(h, 0.0), exponent);
          gl_FragColor = vec4(mix(bottomColor, topColor, f), 1.0);
        }
      `,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(480, 24, 16), this.skyMaterial);
    this.dome.renderOrder = -100;
    scene.add(this.dome);

    const range = fogRange(renderDistanceChunks);
    this.fog = new THREE.Fog(DAY_BOTTOM.clone(), range.near, range.far);
    scene.fog = this.fog;

    this.stars = null;
    this.sunSprite = null;
    this.moonSprite = null;
    this.clouds = null;
    this.surfaceBackground = new THREE.Color(0x9ec7ff);
  }

  setRenderDistance(chunks: number): void {
    this.renderDistanceChunks = Math.max(1, Math.floor(chunks));
  }

  async load(): Promise<void> {
    const [sunTexture, moonTextureRaw, cloudTexture] = await Promise.all([
      loadTexture(`${TEX}celestial/sun.png`),
      loadTexture(`${TEX}celestial/moon/full_moon.png`),
      loadTexture(`${TEX}clouds.png`),
    ]);
    const moonTexture = moonTextureRaw ? maskMoonTexture(moonTextureRaw) : null;

    if (sunTexture) {
      this.sunSprite = new THREE.Sprite(new THREE.SpriteMaterial({
        map: sunTexture,
        transparent: true,
        depthWrite: false,
        fog: false,
        blending: THREE.AdditiveBlending,
      }));
      this.sunSprite.scale.set(48, 48, 1);
      this.group.add(this.sunSprite);
    }
    if (moonTexture) {
      this.moonSprite = new THREE.Sprite(new THREE.SpriteMaterial({
        map: moonTexture,
        transparent: true,
        depthWrite: false,
        fog: false,
      }));
      this.moonSprite.scale.set(34, 34, 1);
      this.group.add(this.moonSprite);
    }

    const positions = new Float32Array(420 * 3);
    for (let i = 0; i < 420; i += 1) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(1 - Math.random() * 1.05);
      const radius = 420;
      positions[i * 3] = Math.sin(phi) * Math.cos(theta) * radius;
      positions[i * 3 + 1] = Math.cos(phi) * radius;
      positions[i * 3 + 2] = Math.sin(phi) * Math.sin(theta) * radius;
    }
    const starGeometry = new THREE.BufferGeometry();
    starGeometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this.starMaterial = new THREE.PointsMaterial({
      color: 0xffffff,
      size: 1.8,
      sizeAttenuation: false,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      fog: false,
    });
    this.stars = new THREE.Points(starGeometry, this.starMaterial);
    this.group.add(this.stars);

    if (cloudTexture) {
      cloudTexture.wrapS = THREE.RepeatWrapping;
      cloudTexture.wrapT = THREE.RepeatWrapping;
      cloudTexture.repeat.set(1, 1);
      this.cloudMaterial = new THREE.MeshBasicMaterial({
        map: cloudTexture,
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
        side: THREE.DoubleSide,
        fog: false,
      });
      this.clouds = new THREE.Mesh(new THREE.PlaneGeometry(1100, 1100), this.cloudMaterial);
      this.clouds.rotation.x = -Math.PI / 2;
      this.clouds.position.y = 118;
      this.clouds.renderOrder = 5;
      this.scene.add(this.clouds);
      this.cloudTexture = cloudTexture;
    }
  }

  update(dt: number, camera: THREE.Camera): number {
    this.time = (this.time + dt / this.cycleDuration) % 1;
    const angle = this.time * Math.PI * 2;
    this.sunDir.set(
      Math.cos(angle - Math.PI / 2),
      Math.sin(angle - Math.PI / 2),
      0.22,
    ).normalize();
    const altitude = this.sunDir.y;

    const dayFactor = THREE.MathUtils.smoothstep(altitude, -0.12, 0.3);
    const duskFactor = Math.max(0, 1 - Math.abs(altitude) / 0.36) * 0.85;
    this.light = 0.4 + 0.65 * THREE.MathUtils.smoothstep(altitude, -0.18, 0.4);

    const top = NIGHT_TOP.clone().lerp(DAY_TOP, dayFactor).lerp(DUSK_TOP, duskFactor * 0.55);
    const bottom = NIGHT_BOTTOM.clone().lerp(DAY_BOTTOM, dayFactor).lerp(DUSK_BOTTOM, duskFactor * 0.7);
    (this.skyMaterial.uniforms.topColor.value as THREE.Color).copy(top);
    (this.skyMaterial.uniforms.bottomColor.value as THREE.Color).copy(bottom);

    this.fog.color.copy(this.underwater ? UNDERWATER : bottom);
    const range = fogRange(this.renderDistanceChunks);
    this.fog.near = this.underwater ? 1 : range.near;
    this.fog.far = this.underwater ? 26 : range.far;

    this.dome.position.copy(camera.position);
    this.group.position.copy(camera.position);
    this.group.visible = !this.underwater;
    this.dome.visible = !this.underwater;
    if (this.scene.background instanceof THREE.Color) {
      this.scene.background.copy(this.underwater ? UNDERWATER : this.surfaceBackground);
    }
    if (this.stars) this.stars.visible = this.stars.visible && !this.underwater;

    if (this.sunSprite) {
      this.sunSprite.position.copy(this.sunDir).multiplyScalar(400);
      this.sunSprite.visible = altitude > -0.25;
      (this.sunSprite.material as THREE.SpriteMaterial).opacity =
        THREE.MathUtils.clamp((altitude + 0.25) * 5, 0, 1);
    }
    if (this.moonSprite) {
      this.moonSprite.position.copy(this.sunDir).multiplyScalar(-400);
      this.moonSprite.visible = altitude < 0.25;
      (this.moonSprite.material as THREE.SpriteMaterial).opacity =
        THREE.MathUtils.clamp((-altitude + 0.25) * 5, 0, 1);
    }
    if (this.stars && this.starMaterial) {
      this.starMaterial.opacity = Math.max(0, 1 - dayFactor * 1.4);
      this.stars.visible = this.starMaterial.opacity > 0.01;
    }
    if (this.clouds && this.cloudMaterial) {
      this.clouds.position.x = camera.position.x;
      this.clouds.position.z = camera.position.z;
      this.clouds.visible = !this.underwater;
      this.cloudMaterial.opacity = 0.22 + 0.5 * dayFactor;
      this.cloudMaterial.color.setScalar(0.6 + 0.4 * dayFactor);
      if (this.cloudTexture) {
        this.cloudTexture.offset.x += dt * 0.0016;
        this.cloudTexture.offset.y += dt * 0.0004;
      }
    }
    return this.light;
  }

  setUnderwater(value: boolean): void {
    this.underwater = value;
  }
}
