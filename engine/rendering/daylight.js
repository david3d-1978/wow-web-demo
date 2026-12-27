import * as T from '/three/three.module.js';

// A local orthographic light camera records the interval between each
// sunlit pane / outdoor portal and the first solid interior surface.
const size = 640,
  span = 96,
  width = 144,
  height = 88;
const uniform = (value) => ({ value });
const vertexShader = `
varying vec2 paneUV;
varying vec3 lightView;
void main(){
  paneUV=uv;
  vec4 view=modelViewMatrix*vec4(position,1.);
  lightView=view.xyz;
  gl_Position=projectionMatrix*view;
}`;
const project = `
  vec2 packDepth(float depth){
    float d=depth*255.;
    return vec2(floor(d)/255.,fract(d));
  }
  float unpackDepth(vec2 v){return v.x+v.y/255.;}
`;
const source = `
  uniform sampler2D pane;
  uniform bool doorway;
  varying vec2 paneUV;
  varying vec3 lightView;
  ${project}
  void main(){
    // Near grazing incidence the aperture collapses to one or two shadow
    // texels. A full-strength interval there aliases into vertical bands.
    // Use projected area, with a soft cutoff for sub-texel openings.
    vec3 normal=normalize(cross(dFdx(lightView),dFdy(lightView)));
    float incidence=abs(normal.z);
    float light=smoothstep(.06,.34,incidence);
    if(!doorway){
      vec3 glass=texture2D(pane,paneUV).rgb;
      light*=smoothstep(.068,.40,dot(glass,vec3(.32,.55,.13)));
    }
    if(light<.025)discard;
    gl_FragColor=vec4(light,packDepth(gl_FragCoord.z),doorway?1.:0.);
  }
`;
const receiver = `
  uniform sampler2D entryMap;
  ${project}
  void main(){
    vec4 entry=texelFetch(entryMap,ivec2(gl_FragCoord.xy),0);
    if(entry.r==0.)discard;
    float start=unpackDepth(entry.gb);
    float lengthInRoom=(gl_FragCoord.z-start)*${span}.;
    if(lengthInRoom<.045)discard;
    // Keep the stopping surface precise. The interval is limited to 24 yd.
    gl_FragColor=vec4(entry.r,min(1.,lengthInRoom/24.),packDepth(gl_FragCoord.z));
  }
`;

// Pack four cumulative optical path lengths into each texel. The six
// neighboring tiles represent 24 one-yard slices, denser than outdoor fog.
const integrate = `
  uniform sampler2D intervals;
  uniform mat3 rays;
  uniform vec3 origin;
  ${project}
  void main(){
    vec2 t=gl_FragCoord.xy/vec2(${width}.,${height}.);
    vec3 ray=rays*vec3(fract(t)*2.-1.,-1.);
    int first=4*(int(t.x)+3*int(t.y));
    vec4 result=vec4(0.);
    float sum=0.;
    for(int i=0;i<24;i++){
      if(i>=first+4)break;
      for(int j=0;j<3;j++){
        vec3 pos=origin+ray*(float(i)+(float(j)+.5)/3.);
        vec4 tex=texture2D(intervals,pos.xy);
        float remaining=(unpackDepth(tex.ba)-pos.z)*${span}.;
        float travelled=tex.g*24.-remaining;
        float lit=smoothstep(-.05,.14,travelled)*smoothstep(-.06,.06,remaining);
        sum+=lit*tex.r/(1.+.14*max(travelled,0.));
      }
      if(i>=first)result[i-first]=sum;
    }
    gl_FragColor=1.-exp(-result*(.102*length(ray)*${span}.));
  }
`;

function target() {
  return new T.WebGLRenderTarget(size, size, { minFilter: T.NearestFilter, magFilter: T.NearestFilter });
}

function capture(rooms, renderer) {
  const first = target(),
    last = target();
  const light = new T.OrthographicCamera(-32, 32, 32, -32, 1, 1 + span);
  light.up.set(0, 0, 1);
  const clip = new T.Matrix4(),
    bias = new T.Matrix4().makeScale(0.5, 0.5, 0.5).setPosition(0.5, 0.5, 0.5);
  const sources = new T.Scene(),
    walls = new T.Scene(),
    masks = new Map(),
    bounds = new T.Box3();
  const solid = new T.ShaderMaterial({
    vertexShader,
    fragmentShader: receiver,
    side: T.DoubleSide,
    uniforms: { entryMap: uniform(first.texture) },
  });
  const skip = new T.MeshBasicMaterial({ visible: false });
  const polygons = [];
  let panes = 0,
    doors = 0;
  function mask(map) {
    if (!masks.has(map))
      masks.set(
        map,
        new T.ShaderMaterial({
          side: T.BackSide,
          vertexShader,
          fragmentShader: source,
          uniforms: { pane: uniform(map), doorway: uniform(!map) },
        }),
      );
    return masks.get(map);
  }
  function add(scene, g, material, matrix) {
    const proxy = new T.Mesh(g, material);
    proxy.matrixAutoUpdate = false;
    proxy.matrix.copy(matrix);
    proxy.matrixWorldNeedsUpdate = true;
    scene.add(proxy);
  }
  for (const room of rooms) {
    const g = room.geometry,
      meta = g.userData.daylight;
    const box = new T.Box3(new T.Vector3().fromArray(meta.bounds), new T.Vector3().fromArray(meta.bounds, 3));
    bounds.union(box.applyMatrix4(room.matrixWorld));
    add(walls, g, solid, room.matrixWorld);
    const materials = room.material.map((mat) => (mat.userData.window && mat.map ? mask(mat.map) : skip));
    if (materials.some((m) => m !== skip)) {
      panes += materials.filter((m) => m !== skip).length;
      add(sources, g, materials, room.matrixWorld);
    }
    for (const polygon of meta.doors) {
      const positions = [];
      for (let i = 2; i < polygon.length; i++)
        positions.push(...polygon[0], ...polygon[i - 1], ...polygon[i]);
      const door = new T.BufferGeometry();
      door.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
      add(sources, door, mask(null), room.matrixWorld);
      polygons.push(door);
      doors++;
    }
  }
  const center = bounds.getCenter(new T.Vector3()),
    direction = new T.Vector3();
  const radius = Math.min(44, bounds.getSize(new T.Vector3()).length() * 0.51);
  light.left = light.bottom = -radius;
  light.right = light.top = radius;
  light.updateProjectionMatrix();
  const savedColor = new T.Color();
  function refresh(dir) {
    direction.copy(dir);
    light.position.copy(center).addScaledVector(dir, 1 + span * 0.5);
    light.lookAt(center);
    light.updateMatrixWorld();
    clip.multiplyMatrices(bias, light.projectionMatrix).multiply(light.matrixWorldInverse);
    renderer.getClearColor(savedColor);
    const alpha = renderer.getClearAlpha();
    try {
      renderer.setClearColor(0, 0);
      renderer.setRenderTarget(first);
      renderer.render(sources, light);
      renderer.setRenderTarget(last);
      renderer.render(walls, light);
    } finally {
      renderer.setClearColor(savedColor, alpha);
    }
  }
  function dispose() {
    masks.forEach((m) => m.dispose());
    solid.dispose();
    skip.dispose();
    polygons.forEach((g) => g.dispose());
    first.dispose();
    last.dispose();
  }
  return { refresh, dispose, clip, center, direction, panes, doors, texture: last.texture };
}

function field(rooms, renderer) {
  const light = capture(rooms, renderer);
  const atlas = new T.WebGLRenderTarget(width * 3, height * 2, { depthBuffer: false });
  const projection = new T.Matrix4(),
    view = new T.Matrix4(),
    transform = new T.Matrix4();
  const scale = new T.Vector3();
  const rays = uniform(new T.Matrix3()),
    origin = uniform(new T.Vector3());
  const quad = new T.Mesh(
    new T.PlaneGeometry(2, 2),
    new T.ShaderMaterial({
      uniforms: { rays, origin, intervals: uniform(light.texture) },
      vertexShader: 'void main(){gl_Position=vec4(position.xy,0.,1.);}',
      fragmentShader: integrate,
      depthWrite: false,
      depthTest: false,
    }),
  );
  const camera = new T.Camera();
  quad.frustumCulled = false;
  let updates = 0;
  function update(cam, dir, air) {
    const changed = light.direction.dot(dir) < 0.9999997;
    if (changed || !projection.equals(cam.projectionMatrix) || !view.equals(cam.matrixWorld)) {
      const previous = renderer.getRenderTarget();
      try {
        if (changed) light.refresh(dir);
        projection.copy(cam.projectionMatrix);
        view.copy(cam.matrixWorld);
        transform.multiplyMatrices(light.clip, view);
        origin.value.setFromMatrixPosition(transform);
        transform.scale(scale.set(1 / projection.elements[0], 1 / projection.elements[5], 1));
        rays.value.setFromMatrix4(transform);
        renderer.setRenderTarget(atlas);
        renderer.render(quad, camera);
        updates++;
      } finally {
        renderer.setRenderTarget(previous);
      }
    }
    air.paneClip.value.copy(light.clip);
    air.paneMap.value = light.texture;
    air.shafts.value = atlas.texture;
  }
  function dispose() {
    light.dispose();
    quad.geometry.dispose();
    quad.material.dispose();
    atlas.dispose();
  }
  return {
    rooms,
    light,
    update,
    dispose,
    get updates() {
      return updates;
    },
  };
}

export function daylight(scene, renderer, air) {
  const point = new T.Vector3(),
    inverse = new T.Matrix4(),
    box = new T.Box3();
  let current,
    next = 0,
    gain = 0;
  function release() {
    current?.dispose();
    current = null;
    next = 0;
    air.beam.value.w = 0;
    air.shafts.value = air.paneMap.value = null;
  }
  function search(p, now) {
    // Include portal-culled rooms in the blocker pass. A room outside the
    // main camera's view can still receive and stop a shaft.
    const parts = [];
    let best = 10,
      anchor;
    scene.traverse((obj) => {
      const meta = obj.geometry?.userData.daylight;
      if (!meta || !obj.isMesh || !obj.parent.visible) return;
      obj.updateWorldMatrix(true, false);
      parts.push(obj);
      point.copy(p).applyMatrix4(inverse.copy(obj.matrixWorld).invert());
      box.min.fromArray(meta.bounds);
      box.max.fromArray(meta.bounds, 3);
      const distance = box.distanceToPoint(point);
      if (distance < best) {
        anchor = obj;
        best = distance;
      }
    });
    gain = 1 - T.MathUtils.smoothstep(best, 6, 10);
    if (!anchor) release();
    else if (!current?.rooms.includes(anchor)) {
      release();
      const rooms = parts.filter(
        (obj) =>
          obj.parent === anchor.parent &&
          obj.geometry.userData.daylight.building === anchor.geometry.userData.daylight.building &&
          obj.matrixWorld.equals(anchor.matrixWorld),
      );
      current = field(rooms, renderer);
    }
    next = now + 250;
  }
  function update(camera, u, now, cloud, mist) {
    const dir = u.sunDir.value;
    const warmth = 1 - T.MathUtils.smoothstep(dir.z, 0.12, 0.85);
    const sun = u.daylight.value * T.MathUtils.smoothstep(dir.z, 0.015, 0.32);
    const strength = sun * (1 - 0.99 * cloud) ** 2 * (1 - 0.75 * mist);
    if (strength < 0.001) {
      if (current) release();
      return;
    }
    if (now >= next) search(camera.position, now);
    if (!current) return;
    current.update(camera, dir, air);
    air.beam.value.set(1, 0.91 - 0.27 * warmth, 0.68 - 0.34 * warmth, gain * strength);
  }
  return {
    update,
    dispose: release,
    get state() {
      return current
        ? {
            building: current.rooms[0].geometry.userData.daylight.building,
            panes: current.light.panes,
            doors: current.light.doors,
            updates: current.updates,
            gain: air.beam.value.w,
          }
        : null;
    },
  };
}
