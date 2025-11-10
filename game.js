// WebGL Roguelike – v20.0

console.log("[game] boot v20.0");

// 스프라이트 전체 UV(텍스처 전체를 한 장으로 사용할 때)
const FULL_UV_FRAME = { u0:0, v0:0, u1:1, v1:1 };

(() => {
  // ===== WebGL 컨텍스트 생성 =====
  const canvas = document.getElementById('gl');
  const gl = canvas.getContext('webgl', { antialias: true, alpha: false });
  if (!gl) { alert('WebGL 미지원'); return; }

  // ======================================================================================
  //  스프라이트 매니저
  //  - URL 테이블을 기반으로 텍스처 로딩 관리
  //  - 외부에서 registerSprites(map) 호출 → urls 채우기 → loadAll()로 텍스처 로드
  // ======================================================================================
  const SpriteManager = {
    urls: {
      player: "img.png",
      enemy_default: "Front - Idle.png",
      enemy_runner: "Front - Idle.png",
      enemy_tank: "Front - Idle.png",
      enemy_splitter: "Front - Idle.png",
      enemy_mini: "Front - Idle.png",
      enemy_chaser:  "Front - Idle.png",
      boss_centipede: "unnamed.png",
      boss_boomer: "Front - Idle.png",
      boss_stomper: "slime-idle.png",
    },
    tex: {},
    set(key, url){ this.urls[key] = url || ""; },
    setBulk(map){ for (const k in map) this.set(k, map[k]); },
    async loadAll(){
      const entries = Object.entries(this.urls).filter(([_,u])=>u);
      for (const [key, url] of entries){
        try {
          const obj = loadTextureEx(url);   // { tex, w, h } 캐시 기반 로드
          this.tex[key] = obj;
        } catch(e){
          console.warn("스프라이트 로드 실패:", key, url, e);
        }
      }
    },
    get(key){ return this.tex[key]; }
  };

  // 외부에서 사용자 지정 스프라이트 URL을 등록하고 로드
  window.registerSprites = async (map) => { SpriteManager.setBulk(map); await SpriteManager.loadAll(); };

  // ======================================================================================
  //  애니메이션 설정 테이블
  //  - 각 스프라이트 시트의 그리드(cols, rows)와 애니메이션 범위(idle, walk)를 정의
  // ======================================================================================
  const SPRITES = {
    player:         { key:'player',         cols:5, rows:2, idle:[1,1],  walk:[0,10] },
    enemy_default:  { key:'enemy_default',  cols:4, rows:4, idle:[1,1],  walk:[0,10] },
    enemy_runner:   { key:'enemy_runner',   cols:4, rows:4, idle:[1,1],  walk:[0,10] },
    enemy_tank:     { key:'enemy_tank',     cols:4, rows:4, idle:[1,1],  walk:[0,10] },
    enemy_splitter: { key:'enemy_splitter', cols:4, rows:4, idle:[1,1],  walk:[0,10] },
    enemy_mini:     { key:'enemy_mini',     cols:4, rows:4, idle:[1,1],  walk:[0,10] },
    enemy_chaser:   { key:'enemy_chaser',   cols:4, rows:4, idle:[1,1],  walk:[0,10] },
    boss_centipede: { key:'boss_centipede', cols:4, rows:4, idle:[1,8],  walk:[9,16] },
    boss_boomer:    { key:'boss_boomer',    cols:4, rows:4, idle:[1,1],  walk:[0,10] },
    boss_stomper:   { key:'boss_stomper',   cols:4, rows:4, idle:[1,8],  walk:[9,16] },
  };

  // 애니메이션 라이브러리 준비 여부 플래그
  let animReady=false;

  // ======================================================================================
  //  buildAnimations
  //  - SPRITES 테이블을 순회하여 시트 → 프레임 배열(gridFrames) 생성
  //  - Animation/Animator 인스턴스를 AnimLib에 등록
  //  - 플레이어/기존 적에게 Animator 부착
  // ======================================================================================
  async function buildAnimations(){
    for (const name in SPRITES){
      const cfg = SPRITES[name];
      const url = SpriteManager.urls[cfg.key];
      if (!url) continue;

      // 텍스처 캐시에서 가져오거나 새로 로드
      const tObj = textureCache.get(url) || loadTextureEx(url);
      const anims = {};

      // 애니메이션 구간 정의
      const [i0,ic] = cfg.idle || [0,1];
      const [w0,wc] = cfg.walk || [0,1];
      anims.idle = new Animation('idle', gridFrames(cfg.cols, cfg.rows, i0, ic), 0.12, true);
      anims.walk = new Animation('walk', gridFrames(cfg.cols, cfg.rows, w0, wc), 0.08, true);

      // 실제 그릴 텍스처(WebGLTexture)만 보관
      AnimLib[name] = { texObj: tObj.tex, anims };
    }

    animReady=true;

    // 플레이어/적에게 Animator 부착(초기 상태 보정)
    if (player && !player.anim && AnimLib.player){
      player.anim = new Animator(AnimLib.player.texObj, AnimLib.player.anims, 'idle');
    }
    if (Array.isArray(enemies)) {
      for (const e of enemies) if (!e.anim) attachEnemyAnim(e);
    }
  }

  // ======================================================================================
  //  registerSprites 확장
  //  - 텍스처 로드 후 애니메이션 빌드까지 자동 수행
  //  - 중복 buildAnimations() 호출 제거
  // ======================================================================================
  const _origRegister = window.registerSprites;
  window.registerSprites = async (map)=>{
    await _origRegister(map);     // 실제 텍스처 로드
    await buildAnimations();      // 애니메이션 프레임/객체 구성

    if (player && !player.anim) {
      const lib = AnimLib.player;
      if (lib) player.anim = new Animator(lib.texObj, lib.anims, 'idle');
    }
    if (enemies) for (const e of enemies) if (!e.anim) attachEnemyAnim(e);
  };

  // 필요시 애니메이션 보장 초기화
  async function ensureAnims(){ if (!animReady) await buildAnimations(); }

  // ======================================================================================
  //  attachEnemyAnim
  //  - 적 타입 → 스프라이트 키 매핑
  //  - AnimLib에서 Animator를 만들어 적 객체에 부착
  // ======================================================================================
  function attachEnemyAnim(e){
    const key =
      (e.type==='chaser')                           ? 'enemy_chaser'   :
      (e.type==='runner'||e.type==='runner2')       ? 'enemy_runner'   :
      (e.type==='tank'||e.type==='tank2')           ? 'enemy_tank'     :
      (e.type==='splitter'||e.type==='splitter2')   ? 'enemy_splitter' :
      (e.type==='mini')                              ? 'enemy_mini'     :
      (e.type==='boss_centipede'||e.type==='boss_boomer'||e.type==='boss_stomper') ? e.type
                                                                                    : 'enemy_default';
    const lib = AnimLib[key] || AnimLib.enemy_default;
    if (lib) e.anim = new Animator(lib.texObj, lib.anims, 'idle');
  }


  // ======================================================================================
  //  셰이더(스프라이트용)
  //  - VS_SPR: 정점 변환 + UV 전달
  //  - FS_SPR: 텍스처 샘플링 + Tint 적용
  // ======================================================================================
  const VS_SPR = `
    precision mediump float;
    attribute vec2 aPos;   // -0.5~0.5 정규화된 사각형
    attribute vec2 aUV;    // 0~1 UV
    varying vec2 vUV;
    uniform mat3 uModel, uVP;
    void main(){
      vUV = aUV;
      vec3 p = uVP * uModel * vec3(aPos, 1.0);
      gl_Position = vec4(p.xy, 0.0, 1.0);
    }
  `;
  const FS_SPR = `
    precision mediump float;
    varying vec2 vUV;
    uniform sampler2D uTex;
    uniform vec4 uTint;
    void main(){
      vec4 c = texture2D(uTex, vUV);
      gl_FragColor = vec4(c.rgb * uTint.rgb, c.a * uTint.a);
    }
  `;
  const spriteProgram = prog(sh(gl.VERTEX_SHADER, VS_SPR), sh(gl.FRAGMENT_SHADER, FS_SPR));
  const spriteLoc = {
    aPos:   gl.getAttribLocation(spriteProgram, 'aPos'),
    aUV:    gl.getAttribLocation(spriteProgram, 'aUV'),
    uModel: gl.getUniformLocation(spriteProgram, 'uModel'),
    uVP:    gl.getUniformLocation(spriteProgram, 'uVP'),
    uTex:   gl.getUniformLocation(spriteProgram, 'uTex'),
    uTint:  gl.getUniformLocation(spriteProgram, 'uTint'),
  };

  // 스프라이트 그리기용 VBO (정점 + UV)
  const spriteQuad = new Float32Array([
    //  X,   Y,    U,   V
    -0.5, -0.5,  0.0, 1.0,
     0.5, -0.5,  1.0, 1.0,
     0.5,  0.5,  1.0, 0.0,

    -0.5, -0.5,  0.0, 1.0,
     0.5,  0.5,  1.0, 0.0,
    -0.5,  0.5,  0.0, 0.0
  ]);
  const spriteQuadBase = new Float32Array(spriteQuad); // 원복용 백업
  const spriteVBO = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, spriteVBO);
  gl.bufferData(gl.ARRAY_BUFFER, spriteQuad, gl.STATIC_DRAW);

  function bindSpriteVBO(){
    gl.bindBuffer(gl.ARRAY_BUFFER, spriteVBO);
    const stride = 4 * 4; // (x,y,u,v) * float
    gl.vertexAttribPointer(spriteLoc.aPos, 2, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(spriteLoc.aPos);
    gl.vertexAttribPointer(spriteLoc.aUV,  2, gl.FLOAT, false, stride, 8);
    gl.enableVertexAttribArray(spriteLoc.aUV);
  }

  // ======================================================================================
  //  drawSpriteUV
  //  - 특정 프레임 UV로 텍스처 쿼드 렌더링
  //  - VBO의 UV 영역만 SubData로 교체 후 그리며, 그 후 원본으로 복원
  // ======================================================================================
  function drawSpriteUV(x,y,w,h, tex, frame, rot=0, tint=[1,1,1,1], sx=1, sy=1){
    if (!tex || !frame) return false;

    const prevProg = gl.getParameter(gl.CURRENT_PROGRAM);
    gl.useProgram(spriteProgram);

    gl.uniformMatrix3fv(spriteLoc.uVP,false,MVP(cam.x,cam.y,gl.drawingBufferWidth,gl.drawingBufferHeight));
    gl.uniformMatrix3fv(spriteLoc.uModel,false,Mmodel(x,y,w,h,rot,sx,sy));

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.uniform1i(spriteLoc.uTex, 0);
    gl.uniform4fv(spriteLoc.uTint, new Float32Array(tint));

    // 프레임 UV를 현 VBO에 주입
    const {u0,v0,u1,v1} = frame;
    const uvQuad = new Float32Array([
      -0.5,-0.5, u0,v1,  0.5,-0.5, u1,v1,  0.5,0.5, u1,v0,
      -0.5,-0.5, u0,v1,  0.5,0.5,  u1,v0, -0.5,0.5, u0,v0,
    ]);
    gl.bindBuffer(gl.ARRAY_BUFFER, spriteVBO);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, uvQuad);
    bindSpriteVBO();

    gl.drawArrays(gl.TRIANGLES, 0, 6);

    // UV 원복
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, spriteQuadBase);
    gl.useProgram(prevProg);
    return true;
  }

  // ======================================================================================
  //  기본 도형 렌더(라인·사각·원 등)용 셰이더/프로그램
  // ======================================================================================
  const VS = `
    precision mediump float;
    attribute vec2 aPos;
    uniform mat3 uModel, uVP;
    void main(){ vec3 p = uVP * uModel * vec3(aPos, 1.0); gl_Position = vec4(p.xy, 0.0, 1.0); }
  `;
  const FS = `precision mediump float; uniform vec4 uColor; void main(){ gl_FragColor = uColor; }`;

  // 셰이더/프로그램 유틸
  function sh(t,s){const o=gl.createShader(t);gl.shaderSource(o,s);gl.compileShader(o);
    if(!gl.getShaderParameter(o,gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o;}
  function prog(v,f){const p=gl.createProgram();gl.attachShader(p,v);gl.attachShader(p,f);gl.linkProgram(p);
    if(!gl.getProgramParameter(p,gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p)); return p;}

  const program = prog(sh(gl.VERTEX_SHADER,VS), sh(gl.FRAGMENT_SHADER,FS));
  const aPos   = gl.getAttribLocation(program, 'aPos');
  const uModel = gl.getUniformLocation(program, 'uModel');
  const uVP    = gl.getUniformLocation(program, 'uVP');
  const uColor = gl.getUniformLocation(program, 'uColor');

  const SMOKE = {
  scale: 1.8,
  countMul: 1.35,
  ttl: { min: 0.95, max: 1.35 },
  grow: 0.42,
  rise: { min: 28, max: 46 },
  sigma: { min: 0.45, max: 0.70 },
  soft:  { min: 0.35, max: 0.55 },
  alpha: { base: 0.90, core: 0.65 },
  shadow: { base: 0.24, core: 0.14 }
  };

  // ======================================================================================
  //  가우시안 스플랫(연기/폭발) 전용 셰이더
  // ======================================================================================
  const VS_SPLAT = `
    precision mediump float;
    attribute vec2 aPos;
    varying vec2 vUV;
    uniform mat3 uModel, uVP;
    void main(){ vUV = aPos * 2.0; vec3 p = uVP * uModel * vec3(aPos,1.0); gl_Position = vec4(p.xy,0.0,1.0); }
  `;
  const FS_SPLAT = `
    precision mediump float;
    varying vec2 vUV;
    uniform vec4  uColor;  // RGB + base alpha
    uniform float uSigma;  // 가우시안 폭
    uniform float uSoft;   // 가장자리 소프트닝 (0~1)

    void main(){
      float r2     = dot(vUV, vUV);
      float sigma2 = max(0.0001, uSigma * uSigma);

      // 2D 가우시안
      float g = exp(-r2 / (2.0 * sigma2));

      // 원형 가장자리 마스크
      float edge = 1.0 - length(vUV);
      float mask = smoothstep(1.0 - uSoft, 1.0, edge);

      // ★ 프리멀티 알파 출력 (rgb = rgb * alpha)
      float alpha = uColor.a * g * mask;
      vec3  rgbPM = uColor.rgb * alpha;
      gl_FragColor = vec4(rgbPM, alpha);
    }
  `;
  const programSplat = prog(sh(gl.VERTEX_SHADER, VS_SPLAT), sh(gl.FRAGMENT_SHADER, FS_SPLAT));
  const aPos_s   = gl.getAttribLocation(programSplat, 'aPos');
  const uModel_s = gl.getUniformLocation(programSplat, 'uModel');
  const uVP_s    = gl.getUniformLocation(programSplat, 'uVP');
  const uColor_s = gl.getUniformLocation(programSplat, 'uColor');
  const uSigma_s = gl.getUniformLocation(programSplat, 'uSigma');
  const uSoft_s  = gl.getUniformLocation(programSplat, 'uSoft');

  // ======================================================================================
  //  기본 도형 지오메트리(VBO)
  // ======================================================================================
  const quad = new Float32Array([
    -0.5,-0.5,  0.5,-0.5,  0.5,0.5,
    -0.5,-0.5,  0.5,0.5,  -0.5,0.5
  ]);
  const triVerts = new Float32Array([ 0,0.6, -0.5,-0.6, 0.5,-0.6 ]);

  const vbo = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, quad, gl.STATIC_DRAW);

  const triVBO = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, triVBO);
  gl.bufferData(gl.ARRAY_BUFFER, triVerts, gl.STATIC_DRAW);

  // 알파 블렌딩 설정(프리멀티플라이드 알파는 텍스처 업로드 쪽에서 처리)
  gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

  // ======================================================================================
  //  행렬/헬퍼
  // ======================================================================================
  function Mmodel(x,y,w,h,rot=0, sx=1, sy=1){ // ✨ sx, sy 인자 추가
  const c=Math.cos(rot), s=Math.sin(rot);
  // w와 h에 스케일 인자(sx, sy)를 곱하여 최종 크기/반전을 결정
  return new Float32Array([ c*w*sx, s*w*sx, 0, -s*h*sy, c*h*sy, 0, x, y, 1 ]);
}
  function MVP(camX,camY,W,H){ const sx=2/W, sy=2/H, tx=-2*camX/W, ty=-2*camY/H; return new Float32Array([ sx,0,0, 0,sy,0, tx,ty,1 ]); }
  const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
  const clampPt=(x,y)=>({x:clamp(x,0,WORLD.w), y:clamp(y,0,WORLD.h)});
  function setModel(x,y,w,h,rot=0, sx=1, sy=1){ gl.uniformMatrix3fv(uModel,false,Mmodel(x,y,w,h,rot,sx,sy)); } // ✨ sx, sy 인자 추가

  // 기본 도형 그리기
  function drawRect(x,y,w,h,col,rot=0){
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
    gl.enableVertexAttribArray(aPos);
    gl.uniform4fv(uColor,col);
    setModel(x,y,w,h,rot);
    gl.drawArrays(gl.TRIANGLES,0,6);
  }
  function drawDisc(x,y,r,col){ drawRect(x,y,r*2,r*2,col,0); }
  function drawTri(x,y,w,h,col,rot=0){
    gl.useProgram(program);
    gl.uniform4fv(uColor, col);
    gl.bindBuffer(gl.ARRAY_BUFFER, triVBO);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
    gl.enableVertexAttribArray(aPos);
    gl.uniformMatrix3fv(uModel,false,Mmodel(x,y,w,h,rot));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    // 원상 복귀(사각형 VBO로)
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
  }

  // ======================================================================================
  //  텍스처 로더 (캐시 포함)
  //  - 미리 1x1 파란 텍스처로 바인딩 → 로딩 후 실제 이미지로 교체
  //  - 파워오브투는 Mipmap 사용, 아니면 CLAMP + LINEAR
  // ======================================================================================
  const textureCache = new Map();

  function loadTextureEx(url){
    if (textureCache.has(url)) return textureCache.get(url); // {tex,w,h}

    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1,1,0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0,0,255,255]));

    const obj = { tex, w:1, h:1 };
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      console.log('[tex] loaded', url, img.width, 'x', img.height);
      obj.w = img.width; obj.h = img.height;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);

      const isPow2 = (v)=>(v&(v-1))===0;
      if (isPow2(img.width) && isPow2(img.height)){
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      } else {
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      }
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    };
    img.onerror = (e)=>console.warn("텍스처 로드 실패:", url, e);
    img.src = url;

    textureCache.set(url, obj);
    return obj;
  }

  // ======================================================================================
  //  그리드 기반 프레임 배열 생성
  //  - 시트가 cols x rows일 때, 특정 시작 인덱스부터 count개 UV 사각형을 생성
  // ======================================================================================
  function gridFrames(cols, rows, startIndex, count){
    const out=[];
    for(let i=0;i<count;i++){
      const idx=startIndex+i, cx=idx%cols, cy=(idx/cols)|0;
      const u0 = cx/cols,     u1 = (cx+1)/cols;
      const v0 = cy/rows,     v1 = (cy+1)/rows;
      out.push({u0,v0,u1,v1});
    }
    return out;
  }

  // 간단한 애니/애니메이터 클래스
  class Animation { constructor(name, frames, frameTime=0.1, loop=true){ this.name=name; this.frames=frames; this.frameTime=frameTime; this.loop=loop; } }
  class Animator {
    constructor(texObj, animMap, defaultName){
      this.texObj=texObj; this.anims=animMap;
      this.current=animMap[defaultName]||Object.values(animMap)[0];
      this.time=0; this.index=0;
    }
    play(name){
      if(this.anims[name] && this.current!==this.anims[name]){
        this.current=this.anims[name]; this.time=0; this.index=0;
      }
    }
    update(dt){
      if(!this.current) return;
      this.time+=dt;
      while(this.time>=this.current.frameTime){
        this.time-=this.current.frameTime; this.index++;
        if(this.index>=this.current.frames.length)
          this.index = this.current.loop ? 0 : this.current.frames.length-1;
      }
    }
    frame(){ return (this.current && this.current.frames.length)? this.current.frames[this.index] : null; }
  }
  const AnimLib = {}; // key → { texObj, anims:{idle,walk,...} }

  // ======================================================================================
  //  월드/카메라/입력
  // ======================================================================================
  const WORLD = { w: 6400, h: 3600 };
  const cam = { x:WORLD.w/2, y:WORLD.h/2, tx:WORLD.w/2, ty:WORLD.h/2 };

  const keys=new Set();
  const mouse={x:0,y:0,down:false};

  addEventListener('keydown', e=>keys.add(e.code));
  addEventListener('keyup',   e=>keys.delete(e.code));

  // 마우스 다운 시 연사딜레이 초기화는 의도치 않은 연사버그를 유발할 수 있어 주석 처리
  canvas.addEventListener('mousedown', ()=>{ mouse.down = true; /* if (player) player.fireCd = 0; */ });
  addEventListener('mouseup', ()=>mouse.down=false);

  // 캔버스 포커스 고정(키 입력 누락 방지)
  addEventListener('click', ()=>canvas.focus());
  canvas.focus();

  // 디버그/치트 입력
  addEventListener('keydown', e=>{
    if (e.code === 'KeyB') { spawnBoss(); }
    if (e.code === 'KeyK') { kills += 5; }
    if (e.code === 'Digit1') activateWeapon('rifle',15);
    if (e.code === 'Digit2') activateWeapon('magic',15);
    if (e.code === 'Digit3') activateWeapon('bomb',15);
    if (e.code === 'KeyL' && !paused && !inCinematic) {
      // 즉시 레벨업 선택창 열기
      bonusKills += Math.max(0, nextLevelAt - (kills + bonusKills));
      level++;
      nextLevelAt += killsNeededFor(level);
      openItemPicker();
    }
  });

  // ======================================================================================
  //  UI 요소 참조(DOM)
  // ======================================================================================
  const overLay=document.getElementById('gameOver');
  const restartBtn=document.getElementById('restartBtn');
  const lvlLay=document.getElementById('levelUp');
  const cardWrap=document.getElementById('cardWrap');
  const levelInfo=document.getElementById('levelInfo');
  const bossIntro=document.getElementById('bossIntro');
  const bossText=document.getElementById('bossText');
  const bossBar=document.getElementById('bossBar');
  const bossBarName=document.getElementById('bossBarName');
  const bossBarFill=document.getElementById('bossBarFill');
  const showOverlay=b=>overLay.style.display=b?'grid':'none';
  const showLevel=b=>lvlLay.style.display=b?'grid':'none';
  restartBtn.addEventListener('click', ()=>resetGame());
  
  // ======================================================================================
  //  Sound 요소 참조
  // ======================================================================================
  const basicWeapon = document.getElementById('BasicWeapon');
  const BGM = document.getElementById('BGM');
  const bomb = document.getElementById('Bomb');
  const bombThrowing = document.getElementById('BombThrowing');
  const gunFire = document.getElementById('GunFire');
  const magic = document.getElementById('Magic');
  const damage = document.getElementById('Damage');
  const bossLanding = document.getElementById('BossLanding');
  let currentWeaponSound = null;
  
  function playSound(audioElement, volume=0.5) {
	if(!audioElement) return;
	
	const clone = audioElement.cloneNode();
	clone.volume = volume;
	clone.play().catch(e => console.log('Sound playback failed:' , e));
  }
  
  function playBGM() {
	  if(BGM) {
		  BGM.volume = 0.4;
		  BGM.play().catch(e => console.log('BGM playback failed : ', e));
	  }
  }
  addEventListener('click', ()=>{
	  canvas.focus();
	  playBGM();
  });
  canvas.focus();
  
  // 보스 이름/체력바
  const bossNameOf = (t)=> t==='boss_centipede'?'돌진 맹수'
                         : t==='boss_boomer'   ?'부메랑 장인'
                         : t==='boss_stomper'  ?'점프 강타왕'
                         : '보스';
  function showBossBar(b, name='보스'){ bossBar.style.display=b?'block':'none'; bossBarName.textContent=name; }
  function setBossBarRatio(r){ bossBarFill.style.width = `${Math.max(0,Math.min(1,r))*100}%`; }

  // ======================================================================================
  //  기본 스탯/아이템/드랍/무기 상태
  // ======================================================================================
  const statsBase = {
    fireDelay: 0.25, dmg: 3, bulletSpeed: 700, bulletRadius: 6, bulletLife: 0.65,
    pierce: 0, multishot: 1, spreadDeg: 10, moveSpd: 460, maxHp: 20, regen: 0, lifesteal: 0,
    crit: 0, critMul: 2.0, knockback: 50,
  };
  const killsNeededFor = (level)=> 12 + level*8;

  // 임시 무기 상태: type과 만료 시간
  const weaponState = { type: 'default', until: 0 }; // 'default' | 'rifle' | 'magic' | 'bomb'
  function activateWeapon(type, duration=15){
	if(currentWeaponSound) {
		currentWeaponSound.pause();
		currentWeaponSound.currentTime = 0;
		currentWeaponSound = null;
	}
    weaponState.type = type;
    weaponState.type = type;
    weaponState.until = time + duration;

  }
  function maybeExpireWeapon(){
    if (weaponState.type !== 'default' && time >= weaponState.until){
      weaponState.type = 'default';
    }
  }

  // 레벨업 카드 풀(예시)
  const ITEM_POOL = [
    { id:'as1', name:'공속 +10%', desc:'연사 간격 -10%', apply:s=>s.fireDelay*=0.9 },
    { id:'dmg1',name:'데미지 +2',  desc:'+2',              apply:s=>s.dmg+=2 },
    { id:'spd1',name:'이동속도 +10%', desc:'이속 증가',     apply:s=>s.moveSpd*=1.1 },
    { id:'hp1', name:'최대 HP +2', desc:'즉시 2 회복',      apply:(s,p)=>{s.maxHp+=2;p.hp=Math.min(s.maxHp,p.hp+2);} },
    { id:'life',name:'탄 수명 +35%', desc:'더 멀리',         apply:s=>s.bulletLife*=1.35 },
    { id:'pier1',name:'관통 +1',    desc:'적 1명 관통',      apply:s=>s.pierce+=1 },
    { id:'ms2', name:'더블샷',      desc:'동시 2발',        apply:s=>{s.multishot=Math.max(s.multishot,2);} },
    { id:'ls1', name:'흡혈 +1', desc:'적 처치 시 +1 회복', apply:(s)=>{ s.lifesteal = (s.lifesteal||0) + 1; } },
    { id:'tri', name:'트리플샷', desc:'동시 3발', apply:(s)=>{ s.multishot = Math.max(s.multishot, 3); } },
    { id:'spread_up', name:'탄 간격 +6°', desc:'멀티샷 각도 벌어짐', apply:(s)=>{ s.spreadDeg = Math.min(60, s.spreadDeg + 6); } },

    // 임시 무기(15초 지속)
    { id:'w_rifle', name:'무기: 연사형 소총 (15초)', desc:'공속/탄속 x1.5, 빨강~노랑 탄환',
      apply:()=>activateWeapon('rifle',15) },
    { id:'w_magic', name:'무기: 마법 (15초)', desc:'사거리 비례, 주변 적 3명 지속 번개 피해',
      apply:()=>activateWeapon('magic',15) },
    { id:'w_bomb',  name:'무기: 폭탄 (15초)', desc:'이속 1/3 감소, 공속 1/2, 공격력 x3, 스플래시',
      apply:()=>activateWeapon('bomb',15) },
  ];

  // 드랍 테이블
  const DROPS = [
    { id:'exp',    name:'경험치',         color:[0.35,0.70,1.00,1.0], effect:(s,p)=>{ bonusKills += 5; } },
    { id:'potion', name:'회복 포션',      color:[0.30,0.95,0.55,1.0], effect:(s,p)=>{ p.hp=Math.min(s.maxHp,p.hp+2); } },
    { id:'shield', name:'쉴드(+3,최대3)', color:[0.95,0.85,0.30,1.0], effect:(s,p)=>{ p.shield=Math.min(3,(p.shield||0)+3); } },
  ];
  const DROP_PROB = 0.20;

  // ======================================================================================
  //  게임 상태/엔티티 컨테이너
  // ======================================================================================
  const BOSS_STEP = 5;
  let stats, player, bullets, enemies, pickups, time, spawnT, over, paused, kills, level;
  let nextLevelAt, bonusKills;
  let bossesSpawned, nextBossAt, inCinematic=false, cineT=0, cinePhase=0, cineBoss=null;
  let currentBossForHPBar = null;
  const projEnemy=[];   // 적 투사체
  const thorns=[];      // 스톰퍼 가시
  const smokes=[];      // 연기(가우시안 스플랫)
  const explosions=[];  // 폭발 FX

  // ======================================================================================
  //  resetGame
  //  - 스탯/플레이어/스폰/GUI/애니 초기화
  // ======================================================================================
  function resetGame(){
    stats = JSON.parse(JSON.stringify(statsBase));
    player = { x:WORLD.w/2, y:WORLD.h/2, vx:0, vy:0, r:18,
      hp:stats.maxHp, fireCd:0, shield:0, iTime:0,
      kvx:0, kvy:0, kbt:0, contactLock:0, scaleX: 1
    };
    bullets=[]; enemies=[]; pickups=[]; projEnemy.length=0; thorns.length=0; smokes.length=0; explosions.length=0;
    time=0; spawnT=0.2; over=false; paused=false; kills=0; level=0; bonusKills=0;
    nextLevelAt = killsNeededFor(level);
    bossesSpawned = 0; nextBossAt = BOSS_STEP;

    for(let i=0;i<4;i++) spawnEnemy();

    showOverlay(false); showLevel(false);
    bossIntro.style.display='none'; bossText.textContent='';
    showBossBar(false);

    cam.x=player.x; cam.y=player.y; cam.tx=player.x; cam.ty=player.y;
    mouse.x = player.x + 100; mouse.y = player.y;

    currentBossForHPBar = null;
    weaponState.type = 'default'; weaponState.until = 0;

    console.log("[game] reset v20.0");

    ensureAnims().then(()=>{
      const lib = AnimLib.player;
      if (lib) player.anim = new Animator(lib.texObj, lib.anims, 'idle');
    });
  }
  resetGame();

  // 현재 스테이지(시간 경과에 따라 적 풀 구성 변화)
  function currentStage(){ if (time<90) return 0; if (time<180) return 1; if (time<300) return 2; return 3; }

  // 적 스폰 유틸
  function makeEnemy(o){ o.vx=0; o.vy=0; o.maxHp = o.hp; return o; }

  // ======================================================================================
  //  spawnEnemy
  //  - 스테이지에 따라 확률 가중치 풀에서 적 타입 선택
  //  - 생성 후 Animator 부착
  // ======================================================================================
  function spawnEnemy(){
    const st=currentStage(), margin=80;
    const x = Math.random()*(WORLD.w-2*margin)+margin;
    const y = Math.random()*(WORLD.h-2*margin)+margin;

    let pool;
    if (st===0)      pool = [{t:'chaser',w:36},{t:'runner',w:24},{t:'tank',w:14},{t:'splitter',w:10}];
    else if (st===1) pool = [{t:'runner',w:24},{t:'tank',w:16},{t:'splitter',w:14},{t:'runner2',w:12},{t:'tank2',w:8}];
    else if (st===2) pool = [{t:'tank',w:22},{t:'splitter',w:18},{t:'runner2',w:26},{t:'tank2',w:16}];
    else             pool = [{t:'runner2',w:36},{t:'tank2',w:32},{t:'splitter2',w:24}];


    let sum=0; for(const p of pool) sum+=p.w; let r=Math.random()*sum, type=pool[0].t;
    for(const p of pool){ if(r<p.w){ type=p.t; break; } r-=p.w; }

    const push=(o)=>{ const e=makeEnemy(o); attachEnemyAnim(e); enemies.push(e); };

    if(type==='chaser')      push({type:'chaser', x,y, r:22, spd:150, hp:10});
    else if(type==='runner') push({type,x,y, r:16, spd:260, hp:6});
    else if(type==='tank')   push({type,x,y, r:28, spd:90,  hp:25});
    else if(type==='splitter') push({type,x,y, r:20, spd:140, hp:12});

    else if(type==='runner2')  push({type,x,y, r:18, spd:320, hp:12});
    else if(type==='tank2')    push({type,x,y, r:32, spd:110, hp:42});
    else if(type==='splitter2')push({type,x,y, r:22, spd:170, hp:18});
  }

  // ======================================================================================
  //  보스 스폰/연출
  // ======================================================================================
  function spawnBoss(){
    if (bossesSpawned >= 3) return;
    const m=300, x=m+Math.random()*(WORLD.w-2*m), y=m+Math.random()*(WORLD.h-2*m);
    let boss;

    if (bossesSpawned === 0){
      boss = makeEnemy({ type:'boss_centipede', x,y, r:42, hp: 900 + kills*2,
        dashing:false, dashT:0, cooldown:0, spd:0 });
    } else if (bossesSpawned === 1){
      boss = makeEnemy({ type:'boss_boomer', x,y, r:48, spd:120, hp:1000 + kills*2, phase:1, fireCd:0 });
    } else {
      boss = makeEnemy({ type:'boss_stomper', x,y, r:50, spd:0, hp:1000 + kills*2,
        airborne:false, lockMark:false, aimT:0, cooldown:0, targetX:x, targetY:y });
    }

    boss.maxHp = boss.hp;
    enemies.push(boss);
    attachEnemyAnim(boss);

    // 보스 체력바 & 인트로 연출
    showBossBar(true, bossNameOf(boss.type)); setBossBarRatio(1);
    inCinematic=true; paused=true; cineT=0; cinePhase=0; cineBoss=boss;
    bossIntro.style.display='grid'; bossText.textContent='';
  }

  // ======================================================================================
  //  적 투사체(보머 boomerang / 스톰퍼 shard)
  // ======================================================================================
  const projEnemyTypes = { boomer:1, boomer_back:1, shard:1 };

  function throwBoomerang(owner, ang, speed, returnTime, radius = 18, extraLife = 1.0){
    const vx=Math.cos(ang)*speed, vy=Math.sin(ang)*speed;
    projEnemy.push({ kind:'boomer', owner, x:owner.x, y:owner.y, vx, vy, r:radius, t:0, returnTime, life:returnTime*2+extraLife });
  }

  function spawnStompShards(e){
    const N=8, speed=720, life=1.2, r=9;
    for(let i=0;i<N;i++){
      const ang = (Math.PI*2) * (i/N);
      const vx = Math.cos(ang)*speed, vy=Math.sin(ang)*speed;
      projEnemy.push({ kind:'shard', owner:e, x:e.x, y:e.y, vx, vy, r, t:0, returnTime:life, life:life });
    }
  }

  function updateEnemyProjectiles(dt){
    for (let i=projEnemy.length-1;i>=0;--i){
      const p=projEnemy[i];

      // 복귀 단계 boomer_back: 소유자에게 유도
      if (p.kind==='boomer_back' && p.owner){
        const toX = p.owner.x - p.x, toY = p.owner.y - p.y;
        const L = Math.hypot(toX,toY) || 1, speed=Math.hypot(p.vx,p.vy);
        const desiredVx = (toX/L) * speed, desiredVy = (toY/L) * speed;
        const steer = 8.0; // 유도 보정 강도
        p.vx += (desiredVx - p.vx) * Math.min(1, steer*dt);
        p.vy += (desiredVy - p.vy) * Math.min(1, steer*dt);

        // 보스가 boomerang 회수 시 약간의 발사 지연
        const catchDist = (p.owner.r || 40) + p.r + 6;
        if (L < catchDist){
          if (p.owner.type==='boss_boomer') p.owner.fireCd = Math.max(p.owner.fireCd, 0.3);
          projEnemy.splice(i,1);
          continue;
        }
      }

      // 공통 이동/수명
      p.t += dt; p.x += p.vx*dt; p.y += p.vy*dt;

      // boomer → 일정 시간 후 boomer_back(복귀)
      if (p.kind==='boomer' && p.t > p.returnTime){
        p.kind='boomer_back';
        if (p.owner){
          const dx=p.owner.x-p.x, dy=p.owner.y-p.y, L=Math.hypot(dx,dy)||1, speed=Math.hypot(p.vx,p.vy);
          p.vx=(dx/L)*speed; p.vy=(dy/L)*speed;
        } else { p.vx*=-1; p.vy*=-1; }
      }

      p.life -= dt;
      if (p.life<=0){ projEnemy.splice(i,1); continue; }

      // 플레이어 피격 판정
      const dx=player.x-p.x, dy=player.y-p.y, rr=player.r+p.r;
      if (dx*dx+dy*dy < rr*rr){ projEnemy.splice(i,1); hitPlayer('proj_boss', dx, dy); continue; }
    }
  }

  // ======================================================================================
  //  스톰퍼 가시(추가 패턴)
  // ======================================================================================
  function spawnThorns(e){
    const toPlayer = Math.atan2(player.y - e.y, player.x - e.x);
    const dirs = [toPlayer, toPlayer + (2*Math.PI/3), toPlayer - (2*Math.PI/3)];
    for (const ang of dirs){
      thorns.push({
        owner:e, active:true,
        lastX:e.x, lastY:e.y,
        ang,
        tAccum:0,
        age: 0,
        segs:[],
        segMax:10, maxRange:700, homing:0.18, spawnInt:0.10,
        existT:2.0, activation:820, deactivation:1000
      });
    }
  }


  function updateThorns(dt){
    for (let i=thorns.length-1; i>=0; --i){
      const T = thorns[i];
      T.age += dt;

      // 소유자 사망/제거/비활성 → 즉시 파기
      if (!T || !T.owner || !enemies.includes(T.owner) || !T.active){
        thorns.splice(i,1); continue;
      }

      const distP = Math.hypot(player.x - T.owner.x, player.y - T.owner.y);
      if (distP > T.deactivation){ thorns.splice(i,1); continue; }

      if (distP <= T.activation){
        const tipX = T.lastX, tipY = T.lastY;
        const desired = Math.atan2(player.y - tipY, player.x - tipX);
        let dAng = ((desired - T.ang + Math.PI*3)%(Math.PI*2)) - Math.PI;
        const maxTurn = T.homing * dt;
        dAng = Math.max(-maxTurn, Math.min(maxTurn, dAng));
        T.ang += dAng;

        T.tAccum += dt;
        const segLen = 36;
        while (T.tAccum >= T.spawnInt){
          T.tAccum -= T.spawnInt;
          const nx = Math.cos(T.ang), ny = Math.sin(T.ang);
          const L  = T.segs.length ? segLen : segLen*0.8;
          let sx = T.lastX + nx*L;
          let sy = T.lastY + ny*L;

          // 경계 이탈 방지
          if (sx < 0 || sy < 0 || sx > WORLD.w || sy > WORLD.h){ T.active=false; break; }

          // 길이 제한
          const totalLen = Math.hypot(sx - T.owner.x, sy - T.owner.y);
          if (totalLen > T.maxRange) break;

          T.segs.push({ x:sx, y:sy, ang:T.ang, age:0, ttl:T.existT });
          T.lastX = sx; T.lastY = sy;
          if (T.segs.length > T.segMax) T.segs.shift();
        }
      }

      // 세그먼트 수명/충돌
      for (let s=T.segs.length-1; s>=0; --s){
        const seg = T.segs[s];
        seg.age += dt; seg.ttl -= dt;
        if (seg.ttl <= 0 || seg.x<0 || seg.y<0 || seg.x>WORLD.w || seg.y>WORLD.h){
          T.segs.splice(s,1); continue;
        }
        const hitR = 14;
        const dx = player.x - seg.x, dy = player.y - seg.y;
        if (dx*dx+dy*dy < (player.r + hitR)*(player.r + hitR)) hitPlayer('proj_boss', dx, dy);
      }

      // 모든 세그가 사라졌고, 최초 생성 직후가 아니면 정리
      if (T.segs.length === 0){
        if (T.age < 0.25) continue; // 생성 직후 빈 프레임 보호
        thorns.splice(i,1);
      }
    }
  }


  // ======================================================================================
  //  적 AI/이동/보스 패턴
  // ======================================================================================
  function raycastToBounds(x, y, vx, vy, W, H){
    // 속도 벡터(vx, vy) 방향으로 경계까지 걸리는 시간 후보들의 최소값
    const ts = [];
    if (vx > 0) ts.push((W - x) / vx);
    if (vx < 0) ts.push((0 - x) / vx);
    if (vy > 0) ts.push((H - y) / vy);
    if (vy < 0) ts.push((0 - y) / vy);
    const pos = ts.filter(t => t > 0);
    return pos.length ? Math.min(...pos) : 0.0;
  }

  function enemyUpdate(e, dt){
    let ax=0, ay=0;
    const dx=player.x-e.x, dy=player.y-e.y, L=Math.hypot(dx,dy)||1;
    let nx=dx/L, ny=dy/L;

    // ---------- 1보스: 돌진형(센티페드) ----------
    if (e.type==='boss_centipede'){
      // 페이즈 판정(HP 비율)
      const hpRatio = (e.maxHp && e.maxHp>0) ? e.hp / e.maxHp : 1.0;
      const phase = (hpRatio > 0.66) ? 1 : (hpRatio > 0.33 ? 2 : 3);

      // 페이즈별 돌진 속도/대기 쿨타임
      const speedDash =
          (phase === 1) ? 600 :
          (phase === 2) ? 820 :
                          980;

      // 1페 4.2s, 2페 2.6s, 3페 2.0s(약간 랜덤)
      const cdIdleBase =
          (phase === 1) ? 4.2 :
          (phase === 2) ? 2.6 :
                          2.0;
      const cdIdle = cdIdleBase * (0.90 + Math.random()*0.25);

      if (e.dashing){
        // 돌진 중에는 넉백/분리 면역
        e.knockImmune = true; e.separateImmune = true;

        // 돌진 중 접촉한 일반 적들에게 충돌/넉백
        const hitR = e.r + 12;
        for (let j=enemies.length-1; j>=0; --j){
          const t=enemies[j];
          if (t===e) continue;
          const dx=t.x - e.x, dy=t.y - e.y;
          if (dx*dx + dy*dy <= hitR*hitR){
            const dmg = 14;
            t.hp -= dmg;
            const L=Math.hypot(dx,dy)||1, nx=dx/L, ny=dy/L;
            t.vx += nx*260; t.vy += ny*260;
            if (t.hp<=0){
              enemies.splice(j,1);
              onEnemyKilled(t,false);
              spawnSmokeAt(t.x,t.y,Math.max(18,t.r*0.9),Math.min(18,6+(t.r|0)*0.3));
            }
          }
        }

        // 이동/벽 충돌/종료
        e.x += e.vx * dt; e.y += e.vy * dt; e.dashT -= dt;
        let hitWall=false;
        if (e.x<=0){e.x=0;hitWall=true;}
        if (e.x>=WORLD.w){e.x=WORLD.w;hitWall=true;}
        if (e.y<=0){e.y=0;hitWall=true;}
        if (e.y>=WORLD.h){e.y=WORLD.h;hitWall=true;}

        if (hitWall || e.dashT<=0){
          e.dashing=false; e.vx=0; e.vy=0;
          e.cooldown = cdIdle; // 페이즈별로 쿨타임이 짧아져 빈도↑
          e.knockImmune=false; e.separateImmune=false;
        }

      } else {
        // 대기 → 돌진 개시
        if (e.cooldown>0) e.cooldown -= dt;
        else {
          const ang = Math.atan2(player.y - e.y, player.x - e.x);
          e.vx = Math.cos(ang) * speedDash;
          e.vy = Math.sin(ang) * speedDash;

          // 벽까지 예상 시간만큼 돌진 유지
          const tEdge = raycastToBounds(e.x, e.y, e.vx, e.vy, WORLD.w, WORLD.h);
          e.dashT = Math.max(0.01, tEdge + 0.02);

          e.dashing = true;
          e.knockImmune = true; e.separateImmune = true;

          // 2페이즈 이상: 간헐적 연속 돌진(쿨타임 0.5배)
          if (phase >= 2 && Math.random() < (phase===2?0.18:0.32)){
            e.cooldown = cdIdle * 0.5;
          }
        }
      }

    // ---------- 2보스: 부메랑 ----------
    } else if (e.type==='boss_boomer'){
      // 기본 추적 + 주기적 부메랑 투척
      const spd = (e.spd || 120);
      ax += (nx*spd - e.vx)*2.0; ay += (ny*spd - e.vy)*2.0;
      const hpRate = e.maxHp ? e.hp/e.maxHp : 1;
      e.phase = hpRate>0.66?1:(hpRate>0.33?2:3);

      e.fireCd = (e.fireCd||0) - dt;
      if (e.fireCd<=0){
        const base = Math.atan2(dy, dx);
        if (e.phase===1){
          throwBoomerang(e, base, 650, 1.4, 18, 1.2); e.fireCd=1.0;
        } else if (e.phase===2){
          throwBoomerang(e, base-0.17, 720,1.6,18,1.3);
          throwBoomerang(e, base+0.17, 720,1.6,18,1.3); e.fireCd=0.9;
        } else {
          for(let k=-1;k<=1;k++) throwBoomerang(e, base+k*0.22, 800, 1.9, 20, 1.4);
          e.fireCd=0.75;
        }
      }

    // ---------- 3보스: 점프 강타 ----------
    } else if (e.type==='boss_stomper'){
      // 에어본 타임 동안 착지 위치 조준 → 착지 시 샤드/가시 생성
      if (!e.airborne && e.cooldown > 0){ e.cooldown -= dt; }
      else if (e.airborne){
        e.aimT -= dt;
        if (!e.lockMark){ e.targetX = player.x; e.targetY = player.y; if (e.aimT <= 1.0) e.lockMark = true; }
        if (e.aimT <= 0){
          e.airborne=false; e.lockMark=false;
          e.x=e.targetX; e.y=e.targetY;
		  playSound(bossLanding, 0.5);
          spawnStompShards(e);
          if (e.hp<=e.maxHp*0.5) spawnThorns(e);
          e.cooldown=5.0;
        }
      } else if (!e.airborne && e.cooldown<=0){
        e.airborne=true; e.aimT=5.0; e.lockMark=false;
      }

    // ---------- 일반 몹 ----------
    } else {
      // 가속으로 목표 속도에 접근(부드러운 추적)
      const spd = e.spd||150;
      ax += (nx*spd - e.vx)*2.0; ay += (ny*spd - e.vy)*2.0;
    }

    // 돌진 보스 중에는 감속·가속 적용 안 함(직진 유지)
    if (!(e.type==='boss_centipede' && e.dashing)){
      e.vx += ax*dt; e.vy += ay*dt;
      const drag = Math.exp(-dt*3.0);
      e.vx*=drag; e.vy*=drag;
    }

    // 위치 업데이트(월드 경계 클램프)
    e.x = clamp(e.x + e.vx*dt, 0, WORLD.w);
    e.y = clamp(e.y + e.vy*dt, 0, WORLD.h);
  }

  // ======================================================================================
  //  플레이어 피격/넉백
  // ======================================================================================
  const touchDamage = {
    chaser:1, runner:1, splitter:1, mini:1, tank:2,
    runner2:2, splitter2:2, tank2:3,
    boss_centipede:4, boss_boomer:3, boss_stomper:3, proj_boss:2
  };
  const knockbackBy = {
    chaser:180, runner:180, splitter:180, mini:150, tank:240,
    runner2:240, splitter2:240, tank2:300,
    boss_centipede:360, boss_boomer:320, boss_stomper:320, proj_boss:260
  };

  function hitPlayer(kind, dx, dy){
    if (player.iTime > 0) return;
	
    playSound(damage, 0.2);
      // 쉴드 → HP 순서로 피해 처리
      const dmg = touchDamage[kind] || 1;
      if (player.shield > 0) player.shield--;
      else player.hp = Math.max(0, player.hp - dmg);

      // 넉백(현재 속도와 방향을 고려한 임펄스)
      const L = Math.hypot(dx, dy) || 1; const nx = dx/L, ny=dy/L;
      const baseImpulse = (knockbackBy[kind]||140) * 10.0;
      const vdotn = player.vx*nx + player.vy*ny;
      const impulse = (baseImpulse + Math.max(0,-vdotn)*2.0) * 0.85;
      player.kvx += nx*impulse; player.kvy += ny*impulse; player.kbt=0.35;

      // 과도한 넉백 상한
      const kvLen = Math.hypot(player.kvx, player.kvy), kvMax=900;
      if (kvLen>kvMax){ player.kvx=(player.kvx/kvLen)*kvMax; player.kvy=(player.kvy/kvLen)*kvMax; }

      // 무적 시간/게임오버 처리
      player.iTime = 0.5;
      if (player.hp===0){ over=true; showOverlay(true); }
  }

  // ======================================================================================
  //  레벨업 카드 UI
  // ======================================================================================
  function openItemPicker(){
    paused=true;
    const remain = nextLevelAt - (kills + bonusKills);
    levelInfo.textContent = `레벨 ${level} • 다음 레벨까지 ${remain}킬`;
    cardWrap.innerHTML='';
    showLevel(true);

    // 3개 무작위 선택(중복 방지)
    const choices=[];
    while(choices.length<3){
      const c=ITEM_POOL[(Math.random()*ITEM_POOL.length)|0];
      if(!choices.includes(c)) choices.push(c);
    }

    // 카드 버튼 생성
    for(const it of choices){
      const el=document.createElement('button'); el.className='card';
      el.innerHTML=`<h3>${it.name}</h3><p>${it.desc}</p>`;
      el.onclick=()=>{
        it.apply(stats,player);
        if(player.hp>stats.maxHp) player.hp=stats.maxHp;
        showLevel(false); paused=false;
      };
      cardWrap.appendChild(el);
    }
  }

  // ======================================================================================
  //  무기 별 효율 스탯 변환
  //  - weaponState에 따라 일시적으로 stats를 변형하여 사용
  // ======================================================================================
  function getEffective(s){
    if (weaponState.type==='rifle'){
      return { ...s, fireDelay:s.fireDelay/1.5, bulletSpeed:s.bulletSpeed*1.5 };
    } else if (weaponState.type==='bomb'){
      return {
        ...s,
        fireDelay:s.fireDelay*2.0, dmg:s.dmg*3.0, bulletSpeed:s.bulletSpeed*0.7,
        bulletRadius:s.bulletRadius*1.2, bulletLife:s.bulletLife*0.9,
        pierce:0, spreadDeg:6, moveSpd:s.moveSpd*(2/3),
        knockback:s.knockback*1.2
      };
    } else if (weaponState.type==='magic'){
      // 마법은 기본 이동/공속 유지, 발사는 shoot()에서 제외
      return { ...s };
    }
    return { ...s };
  }

  // ======================================================================================
  //  사격
  //  - 마우스 방향으로 multishot/스프레드 적용
  //  - 무기 종류에 따라 탄환 파라미터 변경
  // ======================================================================================
  function shoot(){
    const eff=getEffective(stats);
    const dx=mouse.x-player.x, dy=mouse.y-player.y, baseAng=Math.atan2(dy,dx);

    // 마법 무기는 지속 피해 전용(사격 없음)
    if (weaponState.type==='magic'){ return; }

    const n=eff.multishot, spread=(Math.PI/180)*eff.spreadDeg;
    const total=n>1?spread*(n-1):0;

    for(let i=0;i<n;i++){
      const ang=baseAng - total/2 + (n===1?0:(i*spread));
      const vx=Math.cos(ang)*eff.bulletSpeed, vy=Math.sin(ang)*eff.bulletSpeed;

      const kind = (weaponState.type==='rifle') ? 'rifle'
                 : (weaponState.type==='bomb')  ? 'bomb'
                 : 'basic';
	  
	  if(kind == 'rifle') {playSound(gunFire, 0.15);}
	  else if(kind == 'bomb') {playSound(bombThrowing, 0.2);}
	  else if(kind == 'basic') {playSound(basicWeapon, 0.2);}
      // 폭탄은 수명/반경을 별도 보정
      const life = (weaponState.type==='bomb') ? Math.max(0.45, eff.bulletLife*0.85) : eff.bulletLife;
      const radius= (weaponState.type==='bomb') ? eff.bulletRadius*1.6
                  : (weaponState.type==='rifle') ? Math.max(4, eff.bulletRadius*0.9)
                  : eff.bulletRadius;

      bullets.push({
        kind,
        x:player.x+(player.r+10)*Math.cos(ang),
        y:player.y+(player.r+10)*Math.sin(ang),
        vx,vy,r:radius, life, dmg:eff.dmg,
        pierce:(kind==='bomb'?0:eff.pierce), kbang:eff.knockback, ang
      });
    }
  }

  // ======================================================================================
  //  창 크기/마우스 변환/메인 루프
  // ======================================================================================
  function resize(){
    // 고DPI 디스플레이 대응(최대 DPR 2)
    const dpr=Math.min(2,devicePixelRatio||1);
    const W=Math.max(2,Math.floor(innerWidth*dpr));
    const H=Math.max(2,Math.floor(innerHeight*dpr));
    if(canvas.width!==W||canvas.height!==H){
      canvas.width=W; canvas.height=H;
      gl.viewport(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight);
    }
  }
  addEventListener('resize', resize); resize();

  // 화면 픽셀 좌표 → 월드 좌표 변환
  canvas.addEventListener('mousemove', (e)=>{
    const r=canvas.getBoundingClientRect();
    const px=(e.clientX-r.left)*(gl.drawingBufferWidth/r.width);
    const py=(e.clientY-r.top )*(gl.drawingBufferHeight/r.height);
    const halfW=gl.drawingBufferWidth*0.5, halfH=gl.drawingBufferHeight*0.5;
    mouse.x=cam.x+(px-halfW); mouse.y=cam.y+(halfH-py);
  });

  // 고정 타임스텝 업데이트(60Hz), 렌더는 VSync
  let last=performance.now(), acc=0, FIXED=1000/60;
  requestAnimationFrame(function tick(now){
    resize();
    const dt=Math.min(50,now-last); last=now; acc+=dt;
    while(acc>=FIXED){ update(FIXED/1000); acc-=FIXED; }
    render();
    requestAnimationFrame(tick);
  });

  // ======================================================================================
  //  메인 업데이트
  //  - 입력/이동/사격/탄환/적/보스/이펙트/레벨업/바 등 전체 상태 갱신
  // ======================================================================================
  function update(dt){
    if (over) return;
	
	if (weaponState.type === 'magic' && currentWeaponSound === magic && (inCinematic || paused)){
        currentWeaponSound.pause();
        currentWeaponSound.currentTime = 0;
        currentWeaponSound = null;
    }
	
    if (inCinematic){ cinematicUpdate(dt); return; }
    if (paused){ return; }

    time += dt;
    maybeExpireWeapon();

    // 무적/접촉 쿨타임/재생성 등
    if (player.iTime>0) player.iTime -= dt;
    if (player.contactLock>0) player.contactLock -= dt;
    if (stats.regen>0) player.hp=Math.min(stats.maxHp, player.hp+stats.regen*dt);

    // ----- 이동 처리 (넉백 합성) -----
    const eff=getEffective(stats); let ax=0,ay=0;
    if(keys.has('KeyW')||keys.has('ArrowUp')) ay+=1;
    if(keys.has('KeyS')||keys.has('ArrowDown')) ay-=1;
    if(keys.has('KeyA')||keys.has('ArrowLeft')) ax-=1;
    if(keys.has('KeyD')||keys.has('ArrowRight')) ax+=1;

    const Lm=Math.hypot(ax,ay);
    if(Lm>0){ player.vx=(ax/Lm)*eff.moveSpd; player.vy=(ay/Lm)*eff.moveSpd; } else { player.vx=player.vy=0; }

    // 피격중 넉백이동과 합성
    const ivScale = (player.kbt>0 ? 0.35 : 1.0);
    let mvx = player.vx * ivScale + player.kvx;
    let mvy = player.vy * ivScale + player.kvy;

    // 위치/경계
    player.x=clamp(player.x+mvx*dt, player.r, WORLD.w-player.r);
    player.y=clamp(player.y+mvy*dt, player.r, WORLD.h-player.r);

    // 넉백 감쇠
    if (player.kbt>0){
      player.kbt -= dt;
      const drag=Math.exp(-dt*6.0);
      player.kvx*=drag; player.kvy*=drag;
    } else {
      player.kvx=0; player.kvy=0;
    }

	const halfW = gl.drawingBufferWidth * 0.5;
	const halfH = gl.drawingBufferHeight * 0.5;
	
	const margin = 40;
	
	let targetX = player.x;
	let targetY = player.y;
	
	const minLimitX = halfW - margin;
	const maxLimitX = WORLD.w - halfW + margin;
	const minLimitY = halfH - margin;
	const maxLimitY = WORLD.h - halfH + margin;
	
	cam.tx = clamp(targetX, minLimitX, maxLimitX);
	cam.ty = clamp(targetY, minLimitY, maxLimitY);
	
    // 카메라 추적 보간
    cam.x+=(cam.tx-cam.x)*Math.min(1,dt*6);
    cam.y+=(cam.ty-cam.y)*Math.min(1,dt*6);

    // ----- 사격(연사 딜레이 준수) -----
    player.fireCd -= dt;
    if (mouse.down && player.fireCd<=0){
      shoot();
      player.fireCd = getEffective(stats).fireDelay; // 연타로도 fireDelay 미준수 불가
    }

    // ----- 탄환 이동/수명/충돌(폭탄은 별도) -----
    for(let i=bullets.length-1;i>=0;--i){
      const b=bullets[i];
      b.x+=b.vx*dt; b.y+=b.vy*dt; b.life-=dt*0.9;

      // 폭탄: 적과 충돌 시 즉시 폭발, 수명 종료 시 지면 폭발
      if (b.kind==='bomb'){
        let exploded=false;
        for (let j=enemies.length-1;j>=0;--j){
          const e=enemies[j], dx=b.x-e.x, dy=b.y-e.y, rr=b.r+e.r;
          if (dx*dx+dy*dy < rr*rr){ explodeAt(b.x,b.y,120,b.dmg); bullets.splice(i,1); exploded=true; playSound(bomb, 0.2); break; }
        }
        if (exploded) continue;
        if (b.life<=0){ explodeAt(b.x,b.y,120,b.dmg); playSound(bomb, 0.2); bullets.splice(i,1); continue; }
      }

      // 화면 밖/수명 종료 시 제거
      if(b.life<=0||b.x<-400||b.x>WORLD.w+400||b.y<-400||b.y>WORLD.h+400) bullets.splice(i,1);
    }

    // ----- 적 스폰 템포(시간이 지날수록 빨라짐, 하한 보장) -----
    spawnT -= dt;
    const minSpawn=0.28, base=0.95 - time*0.018;
    if (spawnT<=0){ spawnEnemy(); spawnT=Math.max(minSpawn, base); }

    // ----- 적 업데이트 & 플레이어 접촉 처리 -----
    for (let ei = enemies.length - 1; ei >= 0; --ei) {
      const e = enemies[ei];
      enemyUpdate(e, dt);

      // 플레이어와의 접촉 처리(밀어내기/피해)
      const dx = player.x - e.x, dy = player.y - e.y;
      const dist = Math.hypot(dx, dy) || 1;
      const rr = player.r + e.r;

      if (dist < rr) {
        const nx = dx / dist, ny = dy / dist;
        const pen = rr - dist;

        // 돌진 보스는 충돌 시 분리량 비율 다르게
        const aIsDashBoss = (e.type==='boss_centipede' && e.dashing && e.separateImmune);
        const pushP = aIsDashBoss ? 0.30*pen : 0.60*pen;
        const pushE = aIsDashBoss ? 0.70*pen : 0.40*pen;

        player.x = clamp(player.x + nx * pushP, player.r, WORLD.w - player.r);
        player.y = clamp(player.y + ny * pushP, player.r, WORLD.h - player.r);
        if (!aIsDashBoss){
          e.x = clamp(e.x - nx * pushE, 0, WORLD.w);
          e.y = clamp(e.y - ny * pushE, 0, WORLD.h);
        }

        // 접촉 데미지 쿨타임
        if (player.contactLock <= 0) { hitPlayer(e.type, dx, dy); player.contactLock = 0.25; }

        // 추가 반발(겹침 완화)
        if (!aIsDashBoss){
          const repel = 40;
          e.x = clamp(e.x - nx*(repel*dt), 0, WORLD.w);
          e.y = clamp(e.y - ny*(repel*dt), 0, WORLD.h);
        }
      }
    }

    // ----- 적 상호 분리(겹침 방지) -----
    for (let i=0;i<enemies.length;i++){
      const a=enemies[i];
      for (let j=i+1;j<enemies.length;j++){
        const b=enemies[j];
        const dx=b.x-a.x, dy=b.y-a.y, dist=Math.hypot(dx,dy)||1;
        const rr=(a.r+b.r)*0.98;
        if (dist<rr){
          const nx=dx/dist, ny=dy/dist;
          const pen=rr-dist;
          const push=pen*0.5;

          const aIsDashBoss = (a.type==='boss_centipede' && a.dashing && a.separateImmune);
          const bIsDashBoss = (b.type==='boss_centipede' && b.dashing && b.separateImmune);

          if (aIsDashBoss && !bIsDashBoss){
            b.x = clamp(b.x + nx*push, 0, WORLD.w); b.y = clamp(b.y + ny*push, 0, WORLD.h);
            b.vx += nx*120; b.vy += ny*120;
          } else if (!aIsDashBoss && bIsDashBoss){
            a.x = clamp(a.x - nx*push, 0, WORLD.w); a.y = clamp(a.y - ny*push, 0, WORLD.h);
            a.vx -= nx*120; a.vy -= ny*120;
          } else {
            a.x = clamp(a.x - nx*push, 0, WORLD.w); a.y = clamp(a.y - ny*push, 0, WORLD.h);
            b.x = clamp(b.x + nx*push, 0, WORLD.w); b.y = clamp(b.y + ny*push, 0, WORLD.h);
          }
        }
      }
    }

    // ----- 적 투사체 업데이트 -----
    updateEnemyProjectiles(dt);

    // ----- 애니메이션 전이/프레임 진행 -----
    if (player && player.anim){
      const moving = (Math.abs(player.vx)+Math.abs(player.vy)) > 1;
      player.anim.play(moving ? 'walk' : 'idle');
      player.anim.update(dt);
    }
    for (const e of enemies){
      if (!e.anim) continue;
      const mv = (Math.abs(e.vx)+Math.abs(e.vy)) > 1;
      e.anim.play(mv ? 'walk' : 'idle');
      e.anim.update(dt);
    }

    // ----- 탄환 vs 적(기본/라이플) -----
    bulletLoop:
    for (let i=bullets.length-1;i>=0;--i){
      const b=bullets[i];
      if (b.kind==='bomb') continue; // 폭탄은 explodeAt로 처리

      for (let j=enemies.length-1;j>=0;--j){
        const e=enemies[j], dx=b.x-e.x, dy=b.y-e.y, rr=b.r+e.r;
        if (dx*dx+dy*dy < rr*rr){
          const isBoss = e.type.startsWith('boss_');
          e.hp -= b.dmg;

          // 보스바 갱신
          if (isBoss){ currentBossForHPBar = e; setBossBarRatio(e.hp/e.maxHp); showBossBar(true, bossNameOf(e.type)); }

          // 돌진 보스 넉백 면역
          const bossDashingImmune = (e.type==='boss_centipede' && e.dashing && e.knockImmune);
          if (!bossDashingImmune){
            const L=Math.hypot(dx,dy)||1, nx=dx/L, ny=dy/L;
            const impulse = (b.kbang||stats.knockback) * (1 + 0.2*(isBoss?0:1));
            e.vx -= nx * impulse; e.vy -= ny * impulse;
          }

          // 처치 처리
          if (e.hp<=0){
            enemies.splice(j,1);
            if (currentBossForHPBar===e) { currentBossForHPBar=null; showBossBar(false); }
            onEnemyKilled(e, isBoss, (b.kind==='rifle'?'rifle':'bullet'));
          }

          // 관통 소모/삭제
          if (b.pierce>0){ b.pierce--; }
          else { bullets.splice(i,1); continue bulletLoop; }
        }
      }
    }

    // ----- 드랍 아이템 흡수 -----
    for (let pi=pickups.length-1; pi>=0; --pi){
      const d=pickups[pi]; d.ttl -= dt;
      if (d.ttl<=0){ pickups.splice(pi,1); continue; }
      const dx=player.x-d.x, dy=player.y-d.y;
      if (dx*dx+dy*dy < (player.r+14)*(player.r+14)){
        const def=DROPS.find(x=>x.id===d.id); if (def) def.effect(stats,player);
        pickups.splice(pi,1);
      }
    }

    // ----- 마법 지속 피해(근접 3명 타겟) -----
    if (weaponState.type==='magic'){
      const baseRange = stats.bulletSpeed*stats.bulletLife;
      const range = Math.max(220, baseRange*0.9);
      const beams = enemies.map(e=>({e, d2:(e.x-player.x)**2 + (e.y-player.y)**2}))
                           .filter(o=>o && o.e && o.d2 <= (range+o.e.r)*(range+o.e.r))
                           .sort((a,b)=>a.d2-b.d2)
                           .slice(0, 3 * Math.max(1, stats.multishot|0));
	  const isBossIntroActive = bossIntro && bossIntro.getAttribute('aria-hidden') !== 'true';
	  
	  
	  if(beams.length > 0){
		  if(currentWeaponSound !== magic) {
			  if(currentWeaponSound){
				  currentWeaponSound.pause();
				  currentWeaponSound.currentTime = 0;
			  }
			  magic.loop = true;
			  magic.volume = 0.2;
			  magic.play().catch(e => console.log('Magic playback failed : ', e));
			  currentWeaponSound = magic;
		  }
	  } else {
		  if(currentWeaponSound === magic) {
			  currentWeaponSound.pause();
			  currentWeaponSound.currentTime = 0;
			  currentWeaponSound = null;
		  }
	  }

      const dps = Math.max(6, stats.dmg*2.0);
      for (const c of beams){
        c.e.hp -= dps * dt;

        // 보스바 실시간 갱신
        if (c.e.type && c.e.type.startsWith('boss_')) {
          currentBossForHPBar = c.e;
          setBossBarRatio(c.e.hp / c.e.maxHp);
          showBossBar(true, bossNameOf(c.e.type));
        }

        if (c.e.hp<=0){
          const idx = enemies.indexOf(c.e);
          if (idx>=0){
            const isBoss=c.e.type.startsWith('boss_');
            enemies.splice(idx,1);
            onEnemyKilled(c.e,isBoss,'magic');
            if(isBoss){ currentBossForHPBar=null; showBossBar(false); }
          }
        }
      }

      // 빔이 유지되는 동안 보스바 갱신
      if (currentBossForHPBar && enemies.includes(currentBossForHPBar)){
        setBossBarRatio(currentBossForHPBar.hp / currentBossForHPBar.maxHp);
        showBossBar(true, bossNameOf(currentBossForHPBar.type));
      }
    }

    // ----- 패턴/이펙트 -----
    updateThorns(dt);
    updateSmokes(dt);
    updateExplosions(dt);

    // ----- 보스 스케줄(누적 처치수 기반) -----
    if (kills >= nextBossAt){
      if (bossesSpawned < 3) {
        spawnBoss();
        bossesSpawned += 1;
        if (bossesSpawned < 3){
          const n = bossesSpawned + 1; // 다음 보스 처치 요구량(삼각수)
          nextBossAt = BOSS_STEP * (n*(n+1)/2);
        } else nextBossAt = Infinity;
      } else nextBossAt = Infinity;
    }

    // ----- 레벨업 체크 -----
    if (!inCinematic && (kills + bonusKills) >= nextLevelAt){
      level++;
      nextLevelAt += killsNeededFor(level);
      openItemPicker();
    }

    // ----- 보스바 유효성 -----
    if (currentBossForHPBar && enemies.includes(currentBossForHPBar)){
      setBossBarRatio(currentBossForHPBar.hp / currentBossForHPBar.maxHp);
      showBossBar(true, bossNameOf(currentBossForHPBar.type));
    } else if (currentBossForHPBar && !enemies.includes(currentBossForHPBar)){
      currentBossForHPBar=null; showBossBar(false);
    }
  }

  // ======================================================================================
  //  처치/드랍/연기 강도
  // ======================================================================================
  function onEnemyKilled(e, isBoss, cause='bullet'){
    kills++;
    if (stats.lifesteal>0) player.hp=Math.min(stats.maxHp, player.hp+stats.lifesteal);

    // 스플리터는 미니 2마리 소환
    if (e.type==='splitter'||e.type==='splitter2'){
      for (let k=0;k<2;k++){
        const child = makeEnemy({ type:'mini', x:e.x+(k?12:-12), y:e.y, r:12, spd:220, hp:4 });
        attachEnemyAnim(child);
        enemies.push(child);
      }
    }

    dropItem(e, isBoss);

    // 무기 원인에 따른 연기 크기/개수 보정
    const szBase = isBoss ? Math.max(30, e.r*1.6) : Math.max(16, e.r*1.1);
    let size = szBase, count;
    if (cause==='rifle'){ size*=0.95; count = isBoss?20:8; }
    else if (cause==='bomb'){ size*=1.15; count = isBoss?26:12; }
    else if (cause==='magic'){ size*=1.05; count = isBoss?22:10; }
    else { count = isBoss?22:9; }
    spawnSmokeAt(e.x, e.y, size, count);
  }

  function dropItem(e, isBoss){
    const guaranteed = isBoss ? 2 : 0;
    const extra = (Math.random()<DROP_PROB)?1:0;
    const count = guaranteed + (isBoss ? extra : (Math.random()<DROP_PROB?1:0));
    for(let i=0;i<count;i++){
      const def=DROPS[(Math.random()*DROPS.length)|0];
      pickups.push({ x:e.x, y:e.y, r:12, id:def.id, name:def.name, color:def.color, ttl:20 });
    }
  }

  // ======================================================================================
  //  보스 인트로 시네마틱
  // ======================================================================================
  function cinematicUpdate(dt){
    if (!cineBoss){ inCinematic=false; paused=false; bossIntro.style.display='none'; return; }

    if (cinePhase===0){
      // 카메라 → 보스
      cam.tx=cineBoss.x; cam.ty=cineBoss.y;
      cam.x+=(cam.tx-cam.x)*Math.min(1,dt*3.5);
      cam.y+=(cam.ty-cam.y)*Math.min(1,dt*3.5);
      cineT+=dt; if(cineT>=1.0){ cineT=0; cinePhase=1; }
      bossText.textContent='';

    } else if (cinePhase===1){
      // "보스 등장!" 타이핑 연출
      const msg="보스 등장!"; cineT+=dt;
      const len=Math.min(msg.length,Math.floor((cineT/1.2)*msg.length)+1);
      bossText.textContent=msg.slice(0,len);
      if(cineT>=1.2){ cineT=0; cinePhase=2; }

    } else if (cinePhase===2){
      // 잠깐 정지
      cineT+=dt; if(cineT>=0.6){ cineT=0; cinePhase=3; }

    } else if (cinePhase===3){
      // 카메라 → 플레이어 복귀
      cam.tx=player.x; cam.ty=player.y;
      cam.x+=(cam.tx-cam.x)*Math.min(1,dt*4.0);
      cam.y+=(cam.ty-cam.y)*Math.min(1,dt*4.0);
      cineT+=dt;
      if(cineT>=0.8){ inCinematic=false; paused=false; cineBoss=null; bossIntro.style.display='none'; }
    }
  }

  // ======================================================================================
  //  연기(가우시안 스플랫) 스폰/업데이트/드로우
  // ======================================================================================
  function spawnSmokeAt(x, y, baseSize, count){
    const n = Math.max(1, Math.floor(count * SMOKE.countMul));
    for (let i=0;i<n;i++){
      const ang = Math.random()*Math.PI*2;
      const spd = 30 + Math.random()*120;
      const vx = Math.cos(ang)*spd, vy=Math.sin(ang)*spd;

      const s = (baseSize * SMOKE.scale) * (0.35 + Math.random()*0.45);
      const ttl = SMOKE.ttl.min + Math.random()*(SMOKE.ttl.max - SMOKE.ttl.min);
      const sigma = SMOKE.sigma.min + Math.random()*(SMOKE.sigma.max - SMOKE.sigma.min);
      const soft  = SMOKE.soft.min  + Math.random()*(SMOKE.soft.max  - SMOKE.soft.min);
      const c = 0.88 + Math.random()*0.10;
      const hRise = SMOKE.rise.min + Math.random()*(SMOKE.rise.max - SMOKE.rise.min);
      const shadow = SMOKE.shadow.base;

      smokes.push({ x, y, vx, vy, size:s, sigma, soft, life:0, ttl,
        color:[c,c,c, SMOKE.alpha.base], h:0, hRise, shadow });

      // 밝은 코어 연기(드물게)
      if (Math.random()<0.25){
        smokes.push({ x, y, vx:0, vy:0, size: baseSize*0.28, sigma: 0.38, soft:0.35, life:0, ttl:0.6,
          color:[0.97,0.97,0.97, SMOKE.alpha.core], h:0, hRise:hRise*0.6, shadow:SMOKE.shadow.core });
      }
    }
  }


  function updateSmokes(dt){
    for (let i=smokes.length-1;i>=0;--i){
      const s=smokes[i]; s.life += dt;

      // 수평/수직 확산
      s.x += s.vx*dt; s.y += s.vy*dt;
      s.h += s.hRise*dt;               
      s.size *= (1.0 + SMOKE.grow*dt); // 천천히 확산

      // 감쇠
      const fric = Math.exp(-dt*1.8);
      s.vx *= fric; s.vy *= fric;

      // 나타남/사라짐 곡선
      const t = s.life / s.ttl;
      const appear = Math.min(1.0, t/0.12);
      const disappear = 1.0 - Math.max(0, (t-0.35)/(1.0-0.35));
      s.color[3] = SMOKE.alpha.base * appear * disappear;

      if (s.life >= s.ttl) { smokes.splice(i,1); }
    }
  }


  function drawSplat(x,y,size,color,sigma=0.65,soft=0.4){
    gl.useProgram(programSplat);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.vertexAttribPointer(aPos_s, 2, gl.FLOAT, false, 0, 0);
    gl.enableVertexAttribArray(aPos_s);
    gl.uniformMatrix3fv(uVP_s, false, MVP(cam.x,cam.y,gl.drawingBufferWidth,gl.drawingBufferHeight));
    gl.uniform4fv(uColor_s, color);
    gl.uniform1f(uSigma_s, sigma);
    gl.uniform1f(uSoft_s, soft);
    gl.uniformMatrix3fv(uModel_s,false, Mmodel(x,y,size,size,0));
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    // 이후 기본 프로그램으로 복구
    gl.useProgram(program);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
    gl.enableVertexAttribArray(aPos);
  }

  // ======================================================================================
  //  폭발 FX(충격파 링/스파크/플래시 조합)
  // ======================================================================================
  function spawnExplosionFX(x, y, R){
    // 확산 링
    explosions.push({ x, y, t:0, ttl:0.50, R0:12, R1:R*1.05 });

    // 방사형 스파크
    const sparks = 10;
    for (let i=0;i<sparks;i++){
      const ang = Math.random()*Math.PI*2;
      const len = R*(0.45+Math.random()*0.4);
      const midx = x + Math.cos(ang)*len*0.5;
      const midy = y + Math.sin(ang)*len*0.5;
      explosions.push({ x:midx, y:midy, t:0, ttl:0.18, line:true, ang, len, w:3 });
    }

    // 중심 플래시
    explosions.push({ x, y, t:0, ttl:0.12, flash:true, size:R*0.55 });
  }

  function explodeAt(x, y, radius, damage){
    // 피해 적용
    for (let k=enemies.length-1;k>=0;--k){
      const t=enemies[k], dx=x-t.x, dy=y-t.y;
      if (dx*dx+dy*dy <= (radius+t.r)*(radius+t.r)){
        t.hp -= damage;

        // 보스바 갱신
        if (t.type && t.type.startsWith('boss_')) {
          currentBossForHPBar = t;
          setBossBarRatio(t.hp / t.maxHp);
          showBossBar(true, bossNameOf(t.type));
        }

        if (t.hp<=0){
          enemies.splice(k,1);
          const isBoss=t.type.startsWith('boss_');
          onEnemyKilled(t,isBoss);
          if(isBoss){ currentBossForHPBar=null; showBossBar(false); }
        }
      }
    }

    // 시각 FX
    spawnExplosionFX(x, y, radius);
    spawnSmokeAt(x, y, Math.max(42, radius*0.45), 14);
  }

  function drawExplosionSmoke(x,y){
    const base=34, cnt=8+Math.random()*6|0;
    spawnSmokeAt(x,y,base,cnt);
  }

  function updateExplosions(dt){
    for (let i=explosions.length-1;i>=0;--i){
      const e = explosions[i];
      e.t += dt;
      if (e.t >= e.ttl) { explosions.splice(i,1); continue; }
    }
  }

  // ======================================================================================
  //  번개(마법 빔 시각화)
  // ======================================================================================
  function fract(x){ return x - Math.floor(x); }
  function nrand(i, t){ return fract(Math.sin(i*43758.5453 + t*12.9898) * 43758.5453); }

  // 두 점 사이 경로를 거칠게 구부려 번개형 폴리라인 생성
  function buildBoltPoints(x1,y1,x2,y2, segs, time){
    const pts = [{x:x1,y:y1}];
    const dx = x2-x1, dy=y2-y1, len=Math.hypot(dx,dy)||1;
    const nx=dx/len, ny=dy/len, px=-ny, py=nx;
    const amp = Math.min(32, 8 + len*0.06);
    for (let i=1;i<segs;i++){
      const t = i/segs;
      const bell = Math.sin(Math.PI * t);
      const jitter = (nrand(i, time*0.045) - 0.5) * 2.0;
      const bend = (Math.sin(time*7.0 + i*1.8) * 0.5 + jitter) * amp * bell;
      const bx = x1 + dx*t + px*bend;
      const by = y1 + dy*t + py*bend;
      pts.push({x:bx, y:by});
    }
    pts.push({x:x2,y:y2});
    return pts;
  }

  // 폭이 있는 라인 폴리라인 렌더(사각형 스트립)
  function drawPolyline(pts, width, col){
    gl.useProgram(program);
    gl.uniform4fv(uColor, col);
    for (let i=0;i<pts.length-1;i++){
      const a=pts[i], b=pts[i+1];
      const ang=Math.atan2(b.y-a.y, b.x-a.x);
      const cx=(a.x+b.x)/2, cy=(a.y+b.y)/2;
      const L=Math.hypot(b.x-a.x, b.y-a.y);
      setModel(cx, cy, Math.max(1,L), width, ang);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    }
  }

  // 가지 번개(포크) 추가
  function drawForks(pts, time, mainWidth, col){
    for (let k=0;k<Math.min(3, Math.floor(pts.length/4)); k++){
      const i = 1 + ((k*3) % Math.max(2, pts.length-2));
      const a = pts[i], b = pts[i+1];
      const ang = Math.atan2(b.y-a.y, b.x-a.x);
      const side = (k%2===0 ? 1 : -1);
      const len = (30 + 40*nrand(i+100,time))*side;
      const forkAng = ang + (0.6 + 0.6*nrand(i+200,time)) * (side>0?1:-1);
      const tx = a.x + Math.cos(forkAng)*len;
      const ty = a.y + Math.sin(forkAng)*len;
      drawPolyline([{x:a.x,y:a.y},{x:tx,y:ty}], mainWidth*0.45, col);
    }
  }

  function drawLightningBolt(x1,y1,x2,y2){
    const now = performance.now()*0.001;
    const segs = 12;
    const pts = buildBoltPoints(x1,y1,x2,y2,segs, now);
    // 글로우/코어/포크를 여러 번 그려 입체감
    drawPolyline(pts, 8,  [0.30, 0.70, 1.00, 0.35]);
    drawPolyline(pts, 5.5,[0.20, 0.60, 1.00, 0.45]);
    drawPolyline(pts, 3.2,[0.70, 0.90, 1.00, 0.95]);
    drawPolyline(pts, 1.5,[0.92, 0.98, 1.00, 0.95]);
    drawForks(pts, now, 3.2, [0.65, 0.88, 1.00, 0.65]);
  }

  // 현재 마법 범위 내 타겟에 번개 라인을 그려줌(렌더 전용)
  function renderMagicBeams(player, enemies, stats){
    const baseRange = stats.bulletSpeed*stats.bulletLife;
    const range = Math.max(220, baseRange*0.9);
    const numBeams = 3 * Math.max(1, stats.multishot|0);
    const beams = enemies
      .map(e=>({e, d2:(e.x-player.x)**2 + (e.y-player.y)**2}))
      .filter(o=>o.e && o.d2 <= (range + (o.e.r || 0)) * (range + (o.e.r || 0)))
      .sort((a,b)=>a.d2-b.d2)
      .slice(0, numBeams);

    for (const b of beams){
      const P1 = clampPt(player.x, player.y);
      const P2 = clampPt(b.e.x, b.e.y);
      drawLightningBolt(P1.x, P1.y, P2.x, P2.y);
    }
  }

  // ======================================================================================
  //  렌더
  // ======================================================================================
  function render(){
    gl.clearColor(0.02,0.04,0.07,1.0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    const W=gl.drawingBufferWidth, H=gl.drawingBufferHeight;

    // 공용 컬러 프로그램/VPM 설정
    gl.useProgram(program);
    gl.uniformMatrix3fv(uVP,false,MVP(cam.x,cam.y,W,H));

    // 배경 그리드
    const gs=160, halfW=W*0.5, halfH=H*0.5;
    const left=cam.x-halfW-2*gs, right=cam.x+halfW+2*gs;
    const bottom=cam.y-halfH-2*gs, top=cam.y+halfH+2*gs;
    const startX=Math.floor(left/gs)*gs, endX=Math.floor(right/gs)*gs;
    const startY=Math.floor(bottom/gs)*gs, endY=Math.floor(top/gs)*gs;

    for(let x=startX; x<=endX; x+=gs) drawRect(x,(startY+endY)/2,4,(endY-startY),[0.14,0.22,0.34,0.55]);
    for(let y=startY; y<=endY; y+=gs) drawRect((startX+endX)/2,y,(endX-startX),4,[0.14,0.22,0.34,0.55]);

    // 원점 십자선
    drawRect(0,0,260,6,[0.22,0.48,0.90,0.65]);
    drawRect(0,0,6,260,[0.22,0.48,0.90,0.65]);

    // 스톰퍼 착지 조준 마커
    for (const e of enemies){
      if (e.type==='boss_stomper' && e.airborne){
        const pulse = 0.5 + 0.5*Math.sin(performance.now()/200);
        const col = e.lockMark ? [0.95,0.35,0.35,0.9] : [0.25,0.80,0.95,0.8];
        const size = 80 + pulse*20;
        drawRect(e.targetX, e.targetY, size, 4, col, 0);
        drawRect(e.targetX, e.targetY, 4, size, col, 0);
      }
    }

    // 플레이어/적 탄환
    for (const b of bullets){
      if (b.kind==='rifle'){
        drawRect(b.x, b.y, 20, 4, [0.92,0.28,0.18,1.0], b.ang);
        drawDisc(b.x + Math.cos(b.ang)*10, b.y + Math.sin(b.ang)*10, 3.5, [0.98,0.86,0.30,1.0]);
      } else if (b.kind==='bomb'){
        drawDisc(b.x, b.y, b.r*1.2, [0.85,0.40,0.20,1.0]);
      } else {
        drawDisc(b.x, b.y, b.r, [0.98, 0.86, 0.40, 1.0]);
      }
    }

    // 적 투사체(부메랑/샤드)
    for (const p of projEnemy){
      const c = (p.kind==='boomer' || p.kind==='boomer_back') ? [0.95,0.75,0.30,1.0]
              : (p.kind==='shard') ? [0.98,0.60,0.40,1.0]
              : [0.95,0.75,0.30,1.0];
      drawDisc(p.x,p.y,p.r,c);
    }

    // 적 렌더(애니가 있으면 프레임 드로우, 없으면 디스크)
    for(const e of enemies){
      let drew=false;

      if (e.anim){
        const fr = e.anim.frame();
        drew = drawSpriteUV(e.x, e.y, e.r*3.0, e.r*3.0, e.anim.texObj, fr, 0, [1,1,1,1]);
      } else {
        const key =
            (e.type==='chaser') ? 'enemy_chaser' :
            (e.type==='runner'||e.type==='runner2') ? 'enemy_runner' :
            (e.type==='tank'||e.type==='tank2')     ? 'enemy_tank'   :
            (e.type==='splitter'||e.type==='splitter2'||e.type==='mini') ? (e.type==='mini'?'enemy_mini':'enemy_splitter') :
            (e.type==='boss_centipede'||e.type==='boss_boomer'||e.type==='boss_stomper') ? e.type : 'enemy_default';

        const tObj = textureCache.get(SpriteManager.urls[key]);
        if (tObj) drew = drawSpriteUV(e.x, e.y, e.r*2.2, e.r*2.2, tObj.tex, FULL_UV_FRAME, 0, [1,1,1,1]);
      }

      // 스프라이트가 없을 때의 기본 도형
      if (!drew){
        const col = e.type==='boss_centipede' ? [0.95,0.60,0.25,1.0]
                  : e.type==='boss_boomer'    ? [0.90,0.30,0.90,1.0]
                  : e.type==='boss_stomper'   ? [0.90,0.40,0.20,1.0]
                  : e.type==='tank'           ? [0.90,0.35,0.25,1.0]
                  : e.type==='runner'         ? [0.95,0.50,0.25,1.0]
                  : e.type==='mini'           ? [0.94,0.30,0.38,0.9]
                  : e.type==='runner2'        ? [0.98,0.62,0.30,1.0]
                  : e.type==='tank2'          ? [0.92,0.42,0.22,1.0]
                  : e.type==='splitter2'      ? [0.96,0.36,0.46,1.0]
                  : [0.94,0.30,0.38,1.0];
        drawDisc(e.x,e.y,e.r,col);
      }

      // 일반 몹 HP바(보스 제외)
      const isBoss = e.type.startsWith('boss_');
      if (!isBoss && e.hp > 0 && e.maxHp && e.maxHp !== e.hp) {
        const barW = 40, barH = 4, barY = e.y + e.r + 10;
        const ratio = Math.max(0, Math.min(1, e.hp / e.maxHp));
        drawRect(e.x, barY, barW, barH, [0.15, 0.15, 0.15, 0.8]);
        drawRect(e.x - (barW - barW*ratio) / 2, barY, barW*ratio, barH, [0.85, 0.20, 0.20, 1.0]);
      }
    }

    // 스톰퍼 가시 그리기
    for (const T of thorns){
      for (const s of T.segs){
        const grow = Math.max(0, Math.min(1, s.age / 0.18));
        const w = 22 * grow, h = 40 * grow;
        drawTri(s.x, s.y, w, h, [0.65,0.68,0.72,0.95], s.ang);
      }
    }

    // 드랍
    for(const d of pickups) drawDisc(d.x,d.y,10, d.color || [0.20,0.85,0.60,1.0]);

    // 연기(그림자→본체 순)
    for (const s of smokes){
      const shadowSize = s.size * 0.5;
      const shadowAlpha = s.shadow;
      drawSplat(s.x, s.y, shadowSize, [0,0,0, shadowAlpha], s.sigma*0.9, 0.5);
      drawSplat(s.x, s.y - s.h*0.25, s.size*(1.0 + s.h*0.006), s.color, s.sigma, s.soft);
    }

    // 폭발 FX
    for (const e of explosions){
      const t = Math.max(0, Math.min(1, e.t / e.ttl));

      if (e.flash){
        // 중심 플래시
        const a = 0.65 * (1.0 - t);
        drawDisc(e.x, e.y, e.size * (1.0 - 0.35*t), [1.0, 0.95, 0.75, a]);
        continue;
      }

      if (e.line){
        // 방사 스파크(선분)
        const len = e.len * (1.0 - t);
        const w   = e.w   * (1.0 - 0.4*t);
        const a   = 0.85 * (1.0 - t);
        drawRect(e.x, e.y, Math.max(1.0, len), Math.max(1.0, w), [1.0,0.86,0.45, a], e.ang);
        continue;
      }

      if (typeof e.R0 === 'number' && typeof e.R1 === 'number'){
        // 쇼크웨이브 링
        const R = e.R0 + (e.R1 - e.R0) * t;
        const a1 = 0.70 * (1.0 - t);
        const a2 = 0.95 * (1.0 - t);
        drawRect(e.x, e.y, R*2, 6, [1.0, 0.85, 0.45, a1], 0);
        drawRect(e.x, e.y, R*2, 2, [1.0, 1.00, 1.00, a2], 0);
        continue;
      }
    }

    // 플레이어(스프라이트/대체)
    const ang=Math.atan2(mouse.y-player.y, mouse.x-player.x);
	let scaleX = 1;
	if(mouse.x < player.x) {
		scaleX = -1;
	} else {
		scaleX = 1;
	}
	
    let drewP=false;
    if (player.anim){
      const fr = player.anim.frame();
      const tint = (player.iTime>0) ? [1.0,0.6,0.6,1.0] : (player.shield>0 ? [0.80,1.00,0.90,1.0] : [1,1,1,1]);
      drewP = drawSpriteUV(player.x, player.y, 100, 100, player.anim.texObj, fr, 0, tint, scaleX, 1);
    } else {
      const tObj = textureCache.get(SpriteManager.urls['player']);
      if (tObj) drewP = drawSpriteUV(player.x, player.y, 48, 48, tObj.tex, FULL_UV_FRAME, ang, [1,1,1,1], scaleX, 1);
    }
    if (!drewP){
      // 점멸/쉴드 색상 피드백
      const blink = (player.iTime>0 && ((performance.now()/80|0)%2===0));
      const pCol = blink ? [1.0,0.4,0.4,1.0] : (player.shield>0 ? [0.40,0.95,0.70,1.0] : [0.33,0.82,0.98,1.0]);
      gl.useProgram(program);
      setModel(player.x, player.y, 48, 24, ang, scaleX, 1); 
      gl.uniform4fv(uColor, pCol);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    }

    // 마법 빔 렌더링
    if (weaponState.type==='magic'){ renderMagicBeams(player, enemies, stats); }

    // HUD(HP/쉴드/경험치/임시무기 남은시간)
    const bw=240,bh=18,pad=18;
    const halfW2=W*0.5, halfH2=H*0.5;
    const hudX=cam.x-halfW2+pad+bw/2, hudY=cam.y+halfH2-pad-bh/2;

    // HP 바
    drawRect(hudX,hudY,bw,bh,[0.15,0.22,0.30,1.0]);
    const ww=(player.hp/stats.maxHp)*bw;
    drawRect(hudX-(bw-ww)/2,hudY,ww,bh,[0.33,0.82,0.48,1.0]);

    // 쉴드 표시
    if(player.shield>0) drawRect(hudX+160,hudY,40,bh,[0.40,0.95,0.70,1.0]);

    // 경험치 게이지f
    const segW=160,segH=12; drawRect(hudX+170,hudY-24,segW,segH,[0.15,0.22,0.30,1.0]);
    const segDone = Math.max(0,(kills+bonusKills) - (nextLevelAt - killsNeededFor(level)));
    const prog = Math.max(0, Math.min(1, segDone / Math.max(1, killsNeededFor(level))));
    drawRect(hudX+170-(segW-segW*prog)/2, hudY-24, segW*prog, segH, [0.30,0.70,1.0,1.0]);

    // 임시 무기 잔여시간 표시
    if (weaponState.type!=='default'){
      const left = Math.max(0, weaponState.until - time);
      const label = weaponState.type==='rifle' ? '연사형 소총'
                   : weaponState.type==='magic' ? '마법'
                   : '폭탄';
      const txtW=260, txtH=14;
      drawRect(hudX, hudY-48, txtW, txtH, [0.10,0.16,0.24,1.0]);
      const ratio = Math.min(1, left/15);
      drawRect(hudX-(txtW-txtW*ratio)/2, hudY-48, txtW*ratio, txtH, [0.90,0.60,0.20,1.0]);

      // 장식선(상단)
      drawRect(hudX, hudY-64, 200, 12, [0.15,0.22,0.30,1.0]);
      drawRect(hudX, hudY-64, 198, 2, [0.85,0.80,0.55,1.0]);
    }

    // 보스바는 DOM으로 별도 표시(bossBar 요소)
  }
})();
