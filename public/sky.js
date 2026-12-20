import * as T from '/three/three.module.js';

// One small repeating noise tile feeds the three cloud octaves.
export function skyDome() {
  const bytes = new Uint8Array(256 * 256);
  for (let i = 0; i < bytes.length; i++) bytes[i] = Math.random() * 256;
  const noise = new T.DataTexture(bytes, 256, 256, T.RedFormat);
  noise.wrapS = noise.wrapT = T.RepeatWrapping;
  noise.minFilter = noise.magFilter = T.LinearFilter;
  noise.needsUpdate = true;
  const sky = new T.Mesh(
    new T.SphereGeometry(205, 40, 24),
    new T.ShaderMaterial({
      side: T.BackSide,
      depthWrite: false,
      uniforms: {
        noiseMap: { value: noise },
        sunDir: { value: new T.Vector3() },
        moonDir: { value: new T.Vector3() },
        horizon: { value: new T.Color() },
        zenith: { value: new T.Color() },
        daylight: { value: 1 },
        overcast: { value: 0 },
        flash: { value: 0 },
        wind: { value: 0 },
      },
      vertexShader: `varying vec3 dir;
    void main(){dir=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader: `varying vec3 dir;
    uniform sampler2D noiseMap;
    uniform vec3 sunDir,moonDir,horizon,zenith;
    uniform float daylight,overcast,flash,wind;
    float noiseAt(vec2 q){
      vec2 f=fract(q);
      return texture2D(noiseMap,(floor(q)+f*f*(3.-2.*f)+.5)/256.).r;
    }
    void main(){
      vec3 d=normalize(dir);
      float alt=smoothstep(-.035,.63,d.z);
      vec3 c=mix(horizon,zenith,alt);
      float a=max(dot(d,sunDir),0.), b=max(dot(d,moonDir),0.);
      float sun=pow(a,18.)*.33+pow(a,320.)*.52+smoothstep(.9991,.9995,a);
      float moon=pow(b,70.)*.22+smoothstep(.9987,.999,b)*.9;
      vec2 p=d.xy/(max(0.,d.z)+.22);
      vec2 s=p*112.;
      float star=step(.993,texture2D(noiseMap,(floor(s)+.5)/256.).r)*(1.-smoothstep(.02,.23,length(fract(s)-.5)));
      c+= (1.-overcast*.95)*smoothstep(-.04,.08,d.z)*
        (sun*vec3(1.,.75,.43)+moon*vec3(.64,.79,1.)+vec3(star*alt*.65*(1.-daylight)));
      vec2 q=p*3.+vec2(wind,wind*.27);
      float n=noiseAt(q)*.57+noiseAt(q*2.9)*.29+noiseAt(q*7.1)*.14;
      float cloud=smoothstep(.53-overcast*.55,.82-overcast*.25,n)*smoothstep(-.02,.22,d.z);
      vec3 lit=mix(vec3(.044,.067,.12),vec3(.96,.93,.85),daylight);
      vec3 clouds=mix(lit,mix(zenith,horizon,n)*(.38+.8*n),overcast);
      c=mix(c,clouds,cloud*.84)+vec3(.62,.73,1.)*flash*(.14+cloud*.54);
      gl_FragColor=vec4(c,1.);
      #include <colorspace_fragment>
    }`,
    }),
  );
  sky.renderOrder = -1000;
  return sky;
}

export function stormEffects(scene, cam) {
  // GPU wrap in world space keeps drops moving continuously during flight.
  const seeds = [],
    ends = [];
  for (let i = 0; i < 2200; i++) {
    const a = [Math.random() * 32, Math.random() * 32, Math.random() * 22];
    seeds.push(...a, ...a);
    ends.push(0, 1);
  }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(seeds, 3));
  g.setAttribute('tail', new T.Float32BufferAttribute(ends, 1));
  const rain = new T.LineSegments(
    g,
    new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { seconds: { value: 0 }, strength: { value: 0 }, base: { value: 0 } },
      vertexShader: `
      attribute float tail;
      uniform float seconds,strength,base;
      varying float alpha;
      void main(){
        vec3 box=vec3(32.,32.,22.);
        vec3 v=vec3(3.2,1.1,-20.);
        vec3 p=mod(position+v*seconds-cameraPosition,box)-box*.5;
        p+=v*tail*.025;
        vec3 w=p+cameraPosition;
        alpha=(.09+.30*tail)*strength*(1.-smoothstep(9.,16.,length(p)))*smoothstep(base,base+.5,w.z);
        gl_Position=projectionMatrix*viewMatrix*vec4(w,1.);
      }`,
      fragmentShader: `varying float alpha;void main(){
      gl_FragColor=vec4(.63,.78,.97,alpha);
      #include <colorspace_fragment>
    }`,
    }),
  );
  rain.frustumCulled = false;
  const bolt = new T.LineSegments(
    new T.BufferGeometry(),
    new T.LineBasicMaterial({ color: 0xdeeaff, transparent: true, depthWrite: false, fog: false }),
  );
  const points = new T.Float32BufferAttribute(new Float32Array(6 * 64), 3);
  bolt.geometry.setAttribute('position', points);
  bolt.frustumCulled = false;
  rain.visible = bolt.visible = false;
  scene.add(rain, bolt);
  function strike() {
    const dir = cam.getWorldDirection(new T.Vector3());
    const a = Math.atan2(dir.y, dir.x) + (Math.random() - 0.5) * 1.05;
    bolt.position.copy(cam.position);
    let i = 0;
    function fork(x, y, z, count, drift) {
      for (let k = 0; k < count; k++) {
        points.setXYZ(i++, x, y, z);
        x += Math.random() * 5 - 2.5 + drift;
        y += Math.random() * 6 - 3;
        z -= 2.6;
        points.setXYZ(i++, x, y, z);
        if (count === 36 && (k === 9 || k === 19)) fork(x, y, z, 12, k === 9 ? -2 : 2);
      }
    }
    fork(121 * Math.cos(a), 121 * Math.sin(a), 88, 36, 0);
    bolt.geometry.setDrawRange(0, i);
    points.needsUpdate = true;
  }
  function update(now, amount, flash, z) {
    rain.visible = amount > 0.01;
    if (rain.visible) {
      const u = rain.material.uniforms;
      u.seconds.value = now * 0.001;
      u.strength.value = amount;
      u.base.value = z - 1;
      g.setDrawRange(0, amount > 0.7 ? 4400 : 2700);
    }
    bolt.visible = flash > 0.025;
    bolt.material.opacity = flash;
  }
  return { rain, bolt, strike, update };
}
