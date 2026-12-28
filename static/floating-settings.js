/* Photorealistic desktop pet settings, live interactive preview & native bridge. */
(() => {
  const FLOAT_BUTTON_META = [
    {
      id: 'task',
      label: '录入待办事项',
      desc: '轻量化速记框，回车或点击右侧对勾即存，默认归入「顺手杂事」分区。',
      badgeClass: 'is-task',
    },
    {
      id: 'note',
      label: '录入随手记录',
      desc: '随时记录一闪而过的想法与备忘，回车即存至「随手记录 / 收件箱」。',
      badgeClass: 'is-note',
    },
    {
      id: 'requirement',
      label: '录入需求',
      desc: '选择所属项目后输入一句话需求，由 AI 自动整理字段并写入当月需求表。',
      badgeClass: 'is-req',
    },
  ];

  const TREAT_ICON_MAP = {
    task: '/floating-pet/icon-bone.png',
    note: '/floating-pet/icon-ball.png',
    requirement: '/floating-pet/icon-treat.png',
  };

  function glassButtonIcon(id) {
    const src = TREAT_ICON_MAP[id] || TREAT_ICON_MAP.task;
    const shape={task:'M4 4H20V20H4Z M7 12L11 16L17 8',note:'M5 3H19V21H5Z M8 8H16 M8 12H16 M8 16H13',requirement:'M8 16A7 7 0 1 1 16 16Z M9 19H15 M11 22H13'};
    return `<svg class="partner-tool" width="23" height="23" viewBox="0 0 24 24" aria-hidden="true"><path d="${shape[id]}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg><img class="float-treat-icon" src="${src}" alt="" draggable="false">`;
  }

  let floatSaving = false;
  const isDesktopShell = Boolean(window.WorkNotesDesktop && window.chrome?.webview);

  function notifyDesktopFloating(command = 'floating-sync') {
    if (isDesktopShell) {
      window.chrome.webview.postMessage(command);
    }
  }

  const initialTab = new URLSearchParams(location.search).get('tab');
  if (initialPage === 'settings' && initialTab === 'floating') {
    V22.settingsTab = 'dog';
  }

  function currentFloatSettings() {
    return state.data?.floating_widget || {
      enabled: true,
      buttons: ['task', 'note', 'requirement'],
      orientation: 'horizontal',
      last_project_id: '',
    };
  }

  /* ---- Live interactive 60fps photorealistic sprite preview ---- */
  const STAGE_W = 420;
  const STAGE_H = 236;
  const FRAME_W = 256;
  const FRAME_H = 200;
  const DRAW_W = 164;
  const DRAW_H = 128;
  const GROUND_Y = 206;
  const GROUND_RATIO = 186 / 200;

  const spriteCache = {};
  let spritesLoading = false;

  function ensureSpritesLoaded() {
    if (spritesLoading) return;
    spritesLoading = true;
    ['lie', 'sit', 'think', 'walk', 'run', 'play', 'ring'].forEach(name => {
      const img = new Image();
      img.decoding = 'async';
      img.src = `/floating-pet/${name}.png`;
      spriteCache[name] = img;
    });
  }

  let previewRaf = 0;
  let previewCanvas = null;

  function stopPreviewLoop() {
    if (previewRaf) {
      cancelAnimationFrame(previewRaf);
      previewRaf = 0;
    }
    previewCanvas = null;
  }

  function mountPreviewEngine() {
    const canvas = document.getElementById('float-pet-preview-canvas');
    const stageEl = canvas?.closest('.float-preview-pet');
    if (!canvas || !stageEl) {
      stopPreviewLoop();
      return;
    }
    if (previewCanvas === canvas && previewRaf) return;
    stopPreviewLoop();
    ensureSpritesLoaded();
    previewCanvas = canvas;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    let hovering = false;
    let pointerX = STAGE_W * 0.5;
    let prevPointerX = pointerX;
    let hasPrevPointer = false;
    let mouseSpeedX = 0;
    let fastChase = false;
    let focusedBtnId = '';
    let focusHold = 0;
    let sitUpRemain = 0;
    let dogX = STAGE_W * 0.5;
    let dogVx = 0;
    let facingRight = true;
    let animPhase = 0;
    let mode = 'lie'; // 'lie' | 'sit' | 'walk' | 'play' | 'chase'
    let modeTime = 0;
    let lieDuration = 7.5;
    let walkTarget = 290;
    let chaseArrived = false;
    let ringX = 278;
    let ringY = GROUND_Y - 14;
    let ringVx = 58;
    let ringVy = -110;
    let ringAngle = 0;
    let ringPhase = 1; // 0=crouch, 1=chase, 2=bat, 3=smile
    let ringTimer = 0;
    let ringBatDone = false;
    let ringRallies = 2;
    let ringAlpha = 0;
    let lastTs = performance.now();

    function isVertical() {
      return stageEl.classList.contains('is-vertical');
    }

    function trackMax() {
      return isVertical() ? 296 : 342;
    }

    function launchPlayRing() {
      const minX = 78;
      const maxX = trackMax();
      const dir = dogX < (minX + maxX) * 0.5 ? 1 : -1;
      mode = 'play';
      modeTime = 0;
      facingRight = dir > 0;
      ringX = Math.max(36, Math.min(maxX - 16, dogX + dir * 72));
      ringY = GROUND_Y - 52;
      ringVx = dir * 70;
      ringVy = -40;
      ringPhase = 0;
      ringTimer = 0;
      ringRallies = 2;
      ringBatDone = false;
    }

    function updatePointer(ev) {
      const rect = stageEl.getBoundingClientRect();
      if (!rect.width) return;
      const ratio = STAGE_W / rect.width;
      pointerX = Math.max(24, Math.min(STAGE_W - 24, (ev.clientX - rect.left) * ratio));
      const btn = ev.target?.closest?.('[data-preview-btn]');
      const nextBtn = btn ? btn.dataset.previewBtn : '';
      if (nextBtn !== focusedBtnId) {
        focusedBtnId = nextBtn;
        focusHold = 0;
        if (nextBtn) {
          chaseArrived = true;
          dogVx = 0;
          fastChase = false;
          sitUpRemain = 0;
        }
      }
    }

    stageEl.addEventListener('pointerenter', ev => {
      const wasLying = mode === 'lie';
      hovering = true;
      hasPrevPointer = false;
      mouseSpeedX = 0;
      updatePointer(ev);
      if (!reducedMotion) {
        mode = 'chase';
        chaseArrived = true;
        fastChase = false;
        sitUpRemain = wasLying ? 0.26 : 0;
      }
    });
    stageEl.addEventListener('pointermove', ev => {
      hovering = true;
      updatePointer(ev);
    });
    stageEl.addEventListener('pointerleave', () => {
      hovering = false;
      hasPrevPointer = false;
      mouseSpeedX = 0;
      focusedBtnId = '';
      if (!reducedMotion && mode === 'chase') {
        launchPlayRing();
      }
    });

    function drawFrame(name, index, x, groundY, faceRight, scaleX = 1, scaleY = 1) {
      const img = spriteCache[name];
      if (!img || !img.complete || !img.naturalWidth) return;
      const count = Math.max(1, Math.floor(img.naturalWidth / FRAME_W));
      const safe = ((index % count) + count) % count;
      const w = DRAW_W * scaleX;
      const h = DRAW_H * scaleY;
      ctx.save();
      ctx.translate(x, groundY);
      if (!faceRight) ctx.scale(-1, 1);
      ctx.drawImage(img, safe * FRAME_W, 0, FRAME_W, FRAME_H, -w * 0.5, -h * GROUND_RATIO, w, h);
      ctx.restore();
    }

    function drawShadow(x, w, h, alpha) {
      if (alpha <= 0.02) return;
      ctx.save();
      ctx.translate(x, GROUND_Y + 2);
      ctx.scale(w * 0.58, h * 0.62);
      const grad = ctx.createRadialGradient(0, 0, 0.12, 0, 0, 1);
      grad.addColorStop(0, `rgba(16, 20, 30, ${(0.25 * alpha).toFixed(3)})`);
      grad.addColorStop(0.55, `rgba(16, 20, 30, ${(0.11 * alpha).toFixed(3)})`);
      grad.addColorStop(1, 'rgba(16, 20, 30, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(0, 0, 1, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    function frame(ts) {
      if (!canvas.isConnected) {
        stopPreviewLoop();
        return;
      }
      const dpr = Math.min(2.5, window.devicePixelRatio || 1);
      const targetW = Math.round(STAGE_W * dpr);
      const targetH = Math.round(STAGE_H * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      const dt = Math.min(0.05, Math.max(0.001, (ts - lastTs) / 1000));
      lastTs = ts;
      const minX = 78;
      const maxX = trackMax();
      dogX = Math.max(minX, Math.min(maxX, dogX));

      if (!reducedMotion) {
        modeTime += dt;
        // Ring physics
        const wantRing = mode === 'play' && ringPhase < 3;
        ringAlpha += ((wantRing ? 1 : 0) - ringAlpha) * Math.min(1, dt * (wantRing ? 6 : 4));
        if (ringAlpha > 0.02) {
          ringVy += 620 * dt;
          ringX += ringVx * dt;
          ringY += ringVy * dt;
          ringAngle += ringVx * 3.4 * dt;
          if (ringY >= GROUND_Y - 14) {
            ringY = GROUND_Y - 14;
            if (Math.abs(ringVy) > 38) {
              ringVy = -ringVy * 0.56;
              ringVx *= 0.88;
            } else {
              ringVy = 0;
              ringVx *= Math.exp(-2.8 * dt);
            }
          }
          if (ringX < 28) { ringX = 28; ringVx = Math.abs(ringVx) * 0.75 + 42; }
          if (ringX > maxX + 24) { ringX = maxX + 24; ringVx = -Math.abs(ringVx) * 0.75 - 42; }
        }

        if (mode === 'chase') {
          if (sitUpRemain > 0) sitUpRemain = Math.max(0, sitUpRemain - dt);
          if (hasPrevPointer) {
            const instSpeed = Math.min(1800, Math.abs(pointerX - prevPointerX) / dt);
            mouseSpeedX += (instSpeed - mouseSpeedX) * Math.min(1, dt * (instSpeed >= mouseSpeedX ? 16 : 6.5));
          } else {
            hasPrevPointer = true;
            mouseSpeedX = 0;
          }
          prevPointerX = pointerX;

          const target = focusedBtnId ? dogX : Math.max(minX, Math.min(maxX, pointerX));
          const dx = target - dogX;
          const absDx = Math.abs(dx);
          if (absDx > 24) {
            chaseArrived = false;
            sitUpRemain = 0;
            facingRight = dx > 0;
            if (!fastChase) {
              if (mouseSpeedX > 240 || (mouseSpeedX > 175 && absDx > 118) || absDx > 175) fastChase = true;
            } else if (mouseSpeedX < 145 && absDx < 105) {
              fastChase = false;
            }
            if (fastChase) {
              const desired = Math.max(-335, Math.min(335, dx * 5.0));
              dogVx += (desired - dogVx) * Math.min(1, dt * 12.5);
            } else {
              const cap = Math.max(64, Math.min(102, mouseSpeedX * 0.92));
              const desired = Math.max(-cap, Math.min(cap, dx * 2.2));
              dogVx += (desired - dogVx) * Math.min(1, dt * 8.0);
            }
            dogX = Math.max(minX, Math.min(maxX, dogX + dogVx * dt));
            const spd = Math.abs(dogVx);
            animPhase += dt * (fastChase && spd > 88 ? 12.2 + (spd - 88) * 0.032 : 6.6 + spd * 0.038);
          } else {
            dogVx *= Math.exp(-15 * dt);
            if (Math.abs(dogVx) < 16) {
              chaseArrived = true;
              fastChase = false;
            }
            if (focusedBtnId) focusHold += dt;
          }
        } else if (mode === 'walk') {
          const dx = walkTarget - dogX;
          if (Math.abs(dx) < 10 || modeTime > 3.2) {
            dogVx = 0;
            const roll = Math.random();
            if (roll < 0.72) {
              mode = 'lie';
              modeTime = 0;
              lieDuration = 7.0 + Math.random() * 4.5;
            } else {
              launchPlayRing();
            }
          } else {
            facingRight = dx > 0;
            dogVx += ((facingRight ? 78 : -78) - dogVx) * Math.min(1, dt * 7);
            dogX = Math.max(minX, Math.min(maxX, dogX + dogVx * dt));
            animPhase += dt * 9.6;
          }
        } else if (mode === 'play') {
          ringTimer += dt;
          if (ringPhase === 0) {
            facingRight = ringX >= dogX;
            dogVx *= Math.exp(-12 * dt);
            animPhase = Math.min(1.4, ringTimer * 2.4);
            if (ringTimer >= 0.52) { ringPhase = 1; ringTimer = 0; animPhase = 0; }
          } else if (ringPhase === 1) {
            const dx = ringX - dogX;
            facingRight = dx >= 0;
            if (Math.abs(dx) <= 44 || ringTimer > 1.7) {
              ringPhase = 2; ringTimer = 0; animPhase = 0; ringBatDone = false;
            } else {
              const desired = Math.max(-245, Math.min(245, dx * 3.8));
              dogVx += (desired - dogVx) * Math.min(1, dt * 10);
              dogX = Math.max(minX, Math.min(maxX, dogX + dogVx * dt));
              animPhase += dt * 14.5;
            }
          } else if (ringPhase === 2) {
            dogVx *= Math.exp(-10 * dt);
            animPhase = ringTimer * 9.5;
            if (!ringBatDone && ringTimer >= 0.19) {
              ringBatDone = true;
              const kick = dogX < (minX + maxX) * 0.5 ? 1 : -1;
              facingRight = kick > 0;
              ringVx = kick * (145 + Math.random() * 65);
              ringVy = -(145 + Math.random() * 50);
            }
            if (ringTimer >= 0.64) {
              ringRallies -= 1;
              ringPhase = ringRallies > 0 ? 1 : 3;
              ringTimer = 0;
              animPhase = 0;
            }
          } else if (ringTimer >= 1.35) {
            mode = 'lie';
            modeTime = 0;
            lieDuration = 7.5 + Math.random() * 4.5;
          }
        } else if (mode === 'lie') {
          dogVx *= Math.exp(-14 * dt);
          if (modeTime > lieDuration) {
            const roll = Math.random();
            if (roll < 0.42) {
              modeTime = 0;
              lieDuration = 6.8 + Math.random() * 4.0;
            } else if (roll < 0.76) {
              mode = 'walk';
              modeTime = 0;
              walkTarget = dogX < (minX + maxX) * 0.5 ? maxX - 30 - Math.random() * 40 : minX + 30 + Math.random() * 40;
            } else {
              launchPlayRing();
            }
          }
        } else {
          // Sit idle
          dogVx *= Math.exp(-14 * dt);
          if (modeTime > 3.0) {
            mode = 'lie';
            modeTime = 0;
            lieDuration = 7.5 + Math.random() * 4.5;
          }
        }
      }

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, STAGE_W, STAGE_H);

      // Draw yellow foam ring prop when playing
      const ringImg = spriteCache.ring;
      if (ringAlpha > 0.02 && ringImg && ringImg.complete && ringImg.naturalWidth) {
        const lift = Math.max(0, (GROUND_Y - 14) - ringY);
        drawShadow(ringX, 26 + lift * 0.14, 7, ringAlpha * Math.max(0.25, 1 - lift / 120));
        ctx.save();
        ctx.globalAlpha = Math.max(0, Math.min(1, ringAlpha));
        ctx.translate(ringX, ringY);
        ctx.rotate((ringAngle * Math.PI) / 180);
        ctx.drawImage(ringImg, -15.5, -15.5, 31, 31);
        ctx.restore();
      }

      // Resolve current dog sprite & shadow
      let strip = 'sit';
      let idx = 0;
      let face = true;
      let liftY = 0;
      let shadowW = 76;
      let shadowA = 1;
      const nowSec = ts / 1000;

      if (reducedMotion) {
        strip = 'lie'; idx = 0; face = true; shadowW = 114;
      } else if (mode === 'lie') {
        strip = 'lie';
        face = true;
        shadowW = 116;
        if (modeTime < 0.22) {
          idx = 7;
        } else {
          const c = modeTime % 9.6;
          if (c < 2.4) idx = 0;
          else if (c < 2.58) idx = 1;
          else if (c < 4.55) idx = 2;
          else if (c < 6.4) idx = 3;
          else if (c < 6.6) idx = 4;
          else if (c < 7.35) idx = 5;
          else idx = 0;
        }
      } else if (mode === 'chase') {
        if (sitUpRemain > 0.13) {
          strip = 'lie'; idx = 6; face = true; shadowW = 94;
        } else if (sitUpRemain > 0) {
          strip = 'lie'; idx = 9; face = true; shadowW = 90;
        } else if (!chaseArrived) {
          const spd = Math.abs(dogVx);
          strip = (fastChase && spd > 88) ? 'run' : 'walk';
          idx = Math.floor(animPhase);
          face = facingRight;
          shadowW = 110;
          if (strip === 'run' && ((idx % 8) === 3 || (idx % 8) === 4)) { shadowW = 94; shadowA = 0.58; }
        } else {
          strip = 'think';
          face = true;
          const wag = Math.floor(focusHold * 5.8) % 2 === 1;
          if (focusedBtnId) {
            if (isVertical() || focusedBtnId === 'requirement') idx = wag ? 10 : 1;
            else if (focusedBtnId === 'task') idx = wag ? 11 : 2;
            else idx = focusHold < 0.55 ? (wag ? 13 : 5) : (wag ? 7 : 6);
          } else {
            const tc = nowSec % 6.2;
            if (tc < 1.1) idx = 0;
            else if (tc < 2.25) idx = 2;
            else if (tc < 3.25) idx = Math.floor(nowSec * 5.6) % 2 === 0 ? 3 : 4;
            else if (tc < 4.35) idx = 1;
            else if (tc < 5.2) idx = 8;
            else idx = 9;
          }
        }
      } else if (mode === 'walk') {
        strip = 'walk'; idx = Math.floor(animPhase); face = facingRight; shadowW = 104;
      } else if (mode === 'play') {
        if (ringPhase === 0) { strip = 'play'; idx = Math.min(1, Math.floor(animPhase)); face = facingRight; shadowW = 98; }
        else if (ringPhase === 1) { strip = 'run'; idx = Math.floor(animPhase); face = facingRight; shadowW = 110; }
        else if (ringPhase === 2) {
          strip = 'play'; idx = Math.min(5, 1 + Math.floor(animPhase)); face = facingRight; shadowW = 96;
          if (idx === 2) liftY = 4;
        } else {
          strip = 'sit'; idx = Math.floor(nowSec * 6.4) % 2 === 0 ? 6 : 7; face = true;
        }
      } else {
        const c = modeTime % 5.2;
        if (c < 1.1) idx = Math.floor(nowSec * 5.2) % 2 === 0 ? 0 : 1;
        else if (c < 1.28) idx = 2;
        else if (c < 2.2) idx = 3;
        else if (c < 2.95) idx = 4;
        else if (c < 3.65) idx = 5;
        else if (c < 4.55) idx = Math.floor(nowSec * 6) % 2 === 0 ? 6 : 7;
        else idx = 8;
        strip = 'sit'; face = true;
      }

      const breath = (strip === 'sit' || strip === 'lie' || strip === 'think') && !reducedMotion
        ? Math.sin(nowSec * (strip === 'lie' ? 1.75 : 2.8)) * 0.011 : 0;
      drawShadow(dogX, shadowW, 13, shadowA);
      drawFrame(strip, idx, dogX, GROUND_Y - liftY, face, 1 - breath * 0.5, 1 + breath);
      ctx.restore();

      previewRaf = requestAnimationFrame(frame);
    }

    previewRaf = requestAnimationFrame(frame);
  }

  function floatingSettingsMarkup() {
    const cfg = currentFloatSettings();
    const activeButtons = FLOAT_BUTTON_META.filter(item => cfg.buttons.includes(item.id));
    const previewBar = `<div class="float-preview-stage" aria-label="伙伴动作预览">
      <div class="float-preview-pet ${cfg.orientation === 'vertical' ? 'is-vertical' : ''} ${cfg.enabled ? '' : 'is-disabled'}" tabindex="0" role="img" aria-label="桌面伙伴与快捷入口">
        <canvas id="float-pet-preview-canvas" class="float-preview-canvas" width="420" height="236"></canvas>
        <div class="float-preview-thought" aria-hidden="true">
          <div class="float-preview-dock">
            ${activeButtons.map((b, i) => `<span class="float-preview-btn ${b.badgeClass}" data-preview-btn="${b.id}" style="--toy-order:${i}" title="${attr(b.label)}">${glassButtonIcon(b.id)}<span class="partner-tool-label">${{task:'待办',note:'随记',requirement:'需求'}[b.id]}</span></span>`).join('')}
          </div>
          <span class="float-thought-orb is-md"></span>
          <span class="float-thought-orb is-sm"></span>
        </div>
      </div>
      <span class="float-preview-caption">${cfg.enabled ? (isDesktopShell ? '把鼠标移到伙伴上，试试快捷入口' : '全局陪伴需要 Windows 桌面版') : '当前已关闭桌面悬浮窗'}</span>
    </div>`;

    const pref='<section class="panel settings-card pet-prefs" id="pet-settings"></section>';
    const gallery='<section id="portrait-settings" aria-label="我的伙伴"></section>';
    if(active==='partners')return `<div class="hub-library">
      <section class="hub-feature panel">
        <div class="hub-kicker">当前伙伴</div>${previewBar}
        <div id="hub-identity"></div>
        <div class="hub-actions"><button class="primary-btn" data-hub="chat">历史对话</button>
        <button class="outline-btn" data-hub="memory">关于我的记忆</button>
        <button class="outline-btn" data-hub="personality">性格与陪伴</button>
        <button class="outline-btn" data-hub="desktop">桌面设置</button></div>
      </section>
      <section class="hub-shelf panel">${gallery}</section>
      <div class="hub-status panel" id="hub-status" role="status"></div>
    </div>`;
    if(active!=='desktop')return pref;
    return `<div class="v22-settings-content floating-settings-wrap hub-desktop">
      <section class="panel settings-card hub-demo">
        <h2>桌面预览</h2>
        ${previewBar}
        <label class="v25-switch float-master-switch">
          <input type="checkbox" role="switch" id="float-widget-enabled" ${cfg.enabled ? 'checked' : ''} ${floatSaving ? 'disabled' : ''}>
          <span><strong>启用桌面全局悬浮窗</strong><small>开启后可直接在桌面聊天、记待办或写随手记录。退出程序后伙伴也会离开。</small></span>
        </label>
      </section>

      ${pref}
      <section class="panel settings-card">
        <h2>桌面快捷入口</h2>
        <p class="hint">移到伙伴上即可使用。<span class="dog-tools-help">骨头饼干记待办，网球写记录，鸡腿录需求。</span>至少保留一个入口。</p>
        <div class="float-btn-check-list">
          ${FLOAT_BUTTON_META.map(item => {
            const checked = cfg.buttons.includes(item.id);
            return `<label class="float-btn-check-card ${checked ? 'is-checked' : ''}">
              <input type="checkbox" data-float-btn="${item.id}" ${checked ? 'checked' : ''} ${floatSaving ? 'disabled' : ''}>
              <span class="float-btn-icon-box ${item.badgeClass}">${glassButtonIcon(item.id)}</span>
              <span class="float-btn-meta">
                <strong>${esc(item.label)}</strong>
                <small>${esc(item.desc)}</small>
              </span>
            </label>`;
          }).join('')}
        </div>
      </section>

      <section class="panel settings-card">
        <h2>按钮排布与桌面位置</h2>
        <div class="pearl-preference float-orientation">
          <div>
            <strong>快捷按钮排布</strong>
            <p class="hint">液态玻璃按钮可在伙伴上方横排，或在右侧竖排。</p>
          </div>
          <div class="pearl-segmented" role="group" aria-label="悬浮窗排列方向">
            <button type="button" data-action="float-orientation" data-value="horizontal" aria-pressed="${cfg.orientation === 'horizontal'}" ${floatSaving ? 'disabled' : ''}>上方横排</button>
            <button type="button" data-action="float-orientation" data-value="vertical" aria-pressed="${cfg.orientation === 'vertical'}" ${floatSaving ? 'disabled' : ''}>右侧竖排</button>
          </div>
        </div>
        <div class="pearl-preference">
          <div>
            <strong>悬浮窗桌面位置</strong>
            <p class="hint">按住伙伴可拖动到屏幕任意位置；多屏切换或找不到伙伴时，可一键召回至当前屏幕右下角并置顶。</p>
          </div>
          <button type="button" class="outline-btn" data-action="float-reset-pos" ${!isDesktopShell ? 'disabled title="桌面客户端运行中可用"' : ''}>召回伙伴到当前屏幕</button>
        </div>
      </section>
    </div>`;
  }

  const sections=[
    ['partners','我的伙伴',/数字人|形象|小狗|宠物|桌面陪伴/],
    ['models','模型与连接',/授权|外发|权限|免审|隐私|直接发送|模型|登录|密钥|连接|助手|ppt|cli|api|ollama/i],
    ['personality','性格与记忆',/聊天|性格|碎碎念|话痨/],
    ['alerts','工作与提醒',/工作|提醒|自动|跟进/],
    ['memory','关于我的记忆',/记忆|记住/],
    ['desktop','桌面交互',/桌面|快捷|位置|动作|悬浮/],
    ['privacy','权限与隐私',/授权|外发|权限|免审|隐私|直接发送/]
  ];
  let active='partners',sub='';
  function select(key){
    if(key==='privacy')key='models';
    active=key==='chat'?'personality':sections.some(x=>x[0]===key)?key:'partners';
    sub=key==='chat'?'聊天':'';
  }
  function view(form){
    const main=['partners','models','alerts'];
    const tabs=sections.filter(x=>main.includes(x[0])).map(([id,label])=>`<button type="button" data-hub="${id}" aria-pressed="${(main.includes(active)?active:'partners')===id}">${label}</button>`).join('');
    const controls=`<nav class="hub-tabs" aria-label="助手设置">${tabs}</nav>`;
    form=form.replace('<div class="pa-settings-body">',controls+'<div class="pa-settings-body">');
    return `<div class="partner-hub" data-hub-page="${active}">${form}${['desktop','personality'].includes(active)?'<div><button class="outline-btn" data-hub="partners">‹ 我的伙伴</button></div>':''}${floatingSettingsMarkup()}</div>`;
  }
  function mount(){
    const hub=document.querySelector('.partner-hub');
    if(!hub){stopPreviewLoop();return}
    hub.querySelectorAll('[data-hub-area]').forEach(el=>el.hidden=el.dataset.hubArea!==active);
    PetCompanion.setup(mountPreviewEngine,stopPreviewLoop);
    const host=hub.querySelector('#pet-settings');
    const mode={personality:sub||'性格',desktop:'桌面交互',models:'智能模型',memory:'记忆',alerts:'工作与提醒'}[active];
    const preview=hub.querySelector('.float-preview-stage');
    if(!preview)stopPreviewLoop();
    const library=hub.querySelector('#portrait-settings');
    Portrait.mount(library);
    if(host&&active==='models'){
      host.className='pa-sec pet-prefs';
      hub.querySelector('[data-hub-area=models]').after(host);
    }
    if(host)PetCompanion.mount(host,mode);
    else if(library)PetCompanion.preview(library);
    if(active==='desktop')Portrait.refresh();
    hub.addEventListener('click',e=>{
      const b=e.target.closest('[data-hub]');
      if(b?.closest('#hub-status')&&b.dataset.hub==='partners'){
        library?.querySelector('[data-portrait="new"]')?.click();return;
      }
      if(b)go(b.dataset.hub);
    });
  }
  async function go(key){
    if(document.querySelector('#dog-settings-form[data-dirty]')&&!await v2Confirm('助手设置尚未保存。放弃修改并切换？'))return;
    if(!canLeave())return;
    select(key);V22.settingsTab='dog';
    if(state.page!=='settings')page('settings');else render();
    document.querySelector('.partner-hub')?.scrollIntoView({block:'start'});
  }
  function canLeave(){
    if(document.querySelector('#pet-settings[data-editing]')){toast('请先保存记忆或取消编辑。',true);return false}
    if(!document.querySelector('#pet-preferences [data-discard]'))return true;
    toast('请先保存陪伴设置或放弃修改。',true);return false;
  }
  window.PartnerHub={mount,view,select,go,canLeave,get active(){return active},
    match:q=>/记忆|记住/.test(q)?'memory':sections.find(x=>q&&(x[1].includes(q)||x[2].test(q)))?.[0]||'partners'};
  if(initialPage==='settings'&&initialTab==='models')select('models');

  async function saveFloatPatch(patch, successMsg, focusId = '') {
    if (floatSaving) return;
    floatSaving = true;
    try {
      const saved = await api('/api/floating-widget', {method: 'POST', body: patch});
      state.data.floating_widget = saved;
      notifyDesktopFloating('floating-sync');
      if (successMsg) toast(successMsg);
    } catch (error) {
      toast(error.message, true);
    } finally {
      floatSaving = false;
      if (state.page === 'settings' && V22.settingsTab === 'dog' && active==='desktop') {
        render();
        if (focusId) document.getElementById(focusId)?.focus({preventScroll: true});
      }
    }
  }

  document.addEventListener('change', event => {
    const el = event.target;
    if (el.id === 'float-widget-enabled') {
      void saveFloatPatch({enabled: el.checked}, el.checked ? '已开启桌面全局悬浮窗' : '已关闭桌面全局悬浮窗', 'float-widget-enabled');
      return;
    }
    if (el.dataset.floatBtn) {
      const cfg = currentFloatSettings();
      const set = new Set(cfg.buttons);
      if (el.checked) set.add(el.dataset.floatBtn);
      else set.delete(el.dataset.floatBtn);
      if (set.size === 0) {
        el.checked = true;
        toast('请至少保留 1 个展示按钮；如需隐藏悬浮窗请关闭上方总开关', true);
        return;
      }
      const nextButtons = ['task', 'note', 'requirement'].filter(id => set.has(id));
      void saveFloatPatch({buttons: nextButtons}, '悬浮窗展示按钮已更新');
    }
  });

  const prevHandle = handleV2;
  handleV2 = async function(action, el) {
    if (action === 'float-orientation') {
      await saveFloatPatch({orientation: el.dataset.value}, '悬浮窗排列方向已更新');
      return true;
    }
    if (action === 'float-reset-pos') {
      notifyDesktopFloating('floating-reset-position');
      toast('已将桌面伙伴召回至当前屏幕右下角');
      return true;
    }
    return prevHandle(action, el);
  };

  document.addEventListener('work-notes-appearance', () => {
    notifyDesktopFloating('floating-sync');
  });

  if (isDesktopShell) {
    window.chrome.webview.addEventListener('message', async event => {
      const msg = event.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'floating-updated' && msg.settings) {
        if (state.data) {
          state.data.floating_widget = msg.settings;
          if (state.page === 'settings' && V22.settingsTab === 'dog' && active==='desktop') render();
        }
      } else if (msg.type === 'floating-data-saved') {
        try {
          await load();
          if (msg.kind === 'requirement' && state.page === 'projects' && state.projectTab === '需求' && typeof rqLoad === 'function') {
            await rqLoad();
          }
        } catch {}
      } else if(msg.type==='open-companion-memory'||msg.type==='open-companion-models'){
        void go(msg.type.slice('open-companion-'.length));
      } else if (msg.type === 'open-floating-settings' || msg.type === 'open-private') {
        void go(msg.type==='open-private'?'chat':'desktop');
      }
    });
  }
})();
