import * as T from '/three/three.module.js';

// One small repeating noise tile feeds the three cloud octaves.
export function skyDome() {
  const bytes = new Uint8Array(256 * 256);
  let seed = 21381;
  for (let i = 0; i < bytes.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    bytes[i] = seed >>> 24;
  }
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
        bands: { value: Array.from({ length: 8 }, () => new T.Color()) },
        fogBackdrop: { value: 0 },
        skyParams: { value: new T.Vector4(0.5, 0.85, 0, 0) },
        cloudDrift: { value: new T.Vector2() },
      },
      vertexShader: `varying vec3 dir;
    void main(){dir=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);gl_Position.z=gl_Position.w;}`,
      fragmentShader: `varying vec3 dir;
    uniform sampler2D noiseMap;
    uniform vec3 sunDir,moonDir,horizon,zenith;
    uniform float daylight,overcast,flash,wind;
    uniform float fogBackdrop;
    uniform vec3 bands[8];
    uniform vec4 skyParams;
    uniform vec2 cloudDrift;
    float noiseAt(vec2 q){
      vec2 f=fract(q);
      return texture2D(noiseMap,(floor(q)+f*f*(3.-2.*f)+.5)/256.).r;
    }
    void main(){
      if(fogBackdrop>=1.){
        gl_FragColor=vec4(horizon,1.);
        #include <colorspace_fragment>
        return;
      }
      vec3 d=normalize(dir);
      float alt=smoothstep(-.035,.63,d.z);
      vec3 c=mix(horizon,zenith,alt);
      // Horizon, smog, two low bands, middle and zenith.
      vec3 band=mix(horizon,bands[3],smoothstep(-.012,.014,d.z));
      band=mix(band,bands[2],smoothstep(.012,.058,d.z));
      band=mix(band,bands[1],smoothstep(.048,.15,d.z));
      band=mix(band,bands[0],smoothstep(.13,.40,d.z));
      band=mix(band,zenith,smoothstep(.35,.85,d.z));
      c=mix(c,band,skyParams.w);
      float a=max(dot(d,sunDir),0.), b=max(dot(d,moonDir),0.);
      float halo=clamp((a-skyParams.y)/max(.005,1.-skyParams.y),0.,1.);
      c=mix(c,bands[7],halo*halo*halo*skyParams.z);
      float sun=pow(a,18.)*.33+pow(a,320.)*.52+smoothstep(.9991,.9995,a);
      float moon=pow(b,70.)*.22+smoothstep(.9987,.999,b)*.9;
      vec2 p=d.xy/(max(0.,d.z)+.22);
      vec2 s=p*112.;
      float star=step(.993,texture2D(noiseMap,(floor(s)+.5)/256.).r)*(1.-smoothstep(.02,.23,length(fract(s)-.5)));
      c+= (1.-overcast*.95)*smoothstep(-.04,.08,d.z)*
        (sun*mix(vec3(1.,.75,.43),bands[4],skyParams.w)+moon*vec3(.64,.79,1.)+vec3(star*alt*.65*(1.-daylight)));
      vec2 q=p*3.+vec2(wind,wind*.27)+cloudDrift;
      vec2 high=p*6.7+vec2(wind*.37,-wind*.55)+cloudDrift*.4;
      float n=noiseAt(q)*.57+noiseAt(q*2.9)*.29+noiseAt(q*7.1)*.14;
      float density=skyParams.x-.5;
      float low=smoothstep(.55-overcast*.52,.82-overcast*.22,n+density*.26);
      float veil=smoothstep(.5,.84,noiseAt(high)*.7+noiseAt(high*2.1)*.3+density*.17);
      float cloud=(low+(1.-low)*veil*.46)*smoothstep(-.02,.18,d.z);
      vec3 lit=mix(vec3(.044,.067,.12),vec3(.96,.93,.85),daylight);
      float rim=clamp((n-noiseAt(q+sunDir.xy*.26))*.9+.2,0.,1.);
      vec3 tinted=mix(bands[6],bands[5],rim+min(.35,pow(a,7.)*.4));
      lit=mix(lit,tinted,skyParams.w*.62);
      vec3 clouds=mix(lit,mix(zenith,horizon,n)*(.38+.8*n),overcast*.87);
      c=mix(c,clouds,cloud*.84)+vec3(.62,.73,1.)*flash*(.14+cloud*.54);
      gl_FragColor=vec4(mix(c,horizon,fogBackdrop),1.);
      #include <colorspace_fragment>
    }`,
    }),
  );
  // Fill only pixels left open by opaque terrain and walls.
  sky.renderOrder = 10000;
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
  // The same world-anchored volume works with either flight or walking.
  const flakes = new T.BufferGeometry();
  flakes.setAttribute(
    'position',
    new T.Float32BufferAttribute(
      seeds.slice(0, 5400).filter((_, i) => i % 6 < 3),
      3,
    ),
  );
  const snow = new T.Points(
    flakes,
    new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { seconds: { value: 0 }, strength: { value: 0 }, base: { value: 0 } },
      vertexShader: `
      uniform float seconds,strength,base;
      varying float alpha;
      void main(){
        vec3 box=vec3(26.,26.,19.);
        float drift=sin(position.x*8.+seconds*.8);
        vec3 speed=vec3(1.6,.5,-2.-fract(position.z));
        vec3 p=mod(position+speed*seconds+vec3(drift,0.,0.)-cameraPosition,box)-box*.5;
        vec3 at=cameraPosition+p;
        alpha=.84*strength*(1.-smoothstep(7.,13.,length(p)))*smoothstep(base,base+.35,at.z);
        gl_Position=projectionMatrix*viewMatrix*vec4(at,1.);
        gl_PointSize=clamp(22./max(1.,gl_Position.w),1.4,5.);
      }`,
      fragmentShader: `varying float alpha;
      void main(){
        gl_FragColor=vec4(.92,.97,1.,alpha*(1.-smoothstep(.13,.5,length(gl_PointCoord-.5))));
        #include <colorspace_fragment>
      }`,
    }),
  );
  snow.frustumCulled = false;
  snow.visible = false;
  scene.add(snow);
  function strike(camera = cam) {
    const dir = camera.getWorldDirection(new T.Vector3());
    const a = Math.atan2(dir.y, dir.x) + (Math.random() - 0.5) * 1.05;
    bolt.position.copy(camera.position);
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
  function update(now, amount, flash, z, snowAmount = 0) {
    rain.visible = amount > 0.01;
    snow.visible = snowAmount > 0.01;
    function animate(obj, strength) {
      if (!obj.visible) return;
      const u = obj.material.uniforms;
      u.seconds.value = now * 0.001;
      u.strength.value = strength;
      u.base.value = z - 1;
    }
    animate(rain, amount);
    animate(snow, snowAmount);
    bolt.visible = flash > 0.025;
    bolt.material.opacity = flash;
  }
  function dispose() {
    for (const obj of [rain, snow, bolt]) {
      obj.removeFromParent();
      obj.geometry.dispose();
      obj.material.dispose();
    }
  }
  return { rain, bolt, snow, strike, update, dispose };
}
