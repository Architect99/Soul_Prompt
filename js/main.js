/**
 * 主流程逻辑
 */
(function () {
  'use strict';

  var QUESTIONS = window.QUESTIONS;
  var RESULTS = window.RESULTS;
  var COMPATIBILITY = window.COMPATIBILITY;

  // 状态
  var state = {
    current: 0,           // 当前答题进度 step（0..QUESTIONS.length-1）
    order: [],            // 题目展示顺序：order[step] = 原题目索引
    answers: [],          // 用户每题选择的 option index（按原题目索引存储）
    scores: { T: 50, P: 50, M: 50, C: 50 },
    locked: false
  };

  // Fisher–Yates 洗牌，返回新数组
  // 若某题题干包含 "最后一个" 关键字，强制锁定到末尾
  function shuffleOrder(n) {
    var arr = [];
    for (var i = 0; i < n; i++) arr.push(i);
    for (var j = n - 1; j > 0; j--) {
      var k = Math.floor(Math.random() * (j + 1));
      var tmp = arr[j];
      arr[j] = arr[k];
      arr[k] = tmp;
    }
    // 锁定包含"最后一个"的题到末尾
    if (typeof QUESTIONS !== 'undefined' && QUESTIONS && QUESTIONS.length === n) {
      var pinnedIdx = -1;
      for (var p = 0; p < n; p++) {
        if (QUESTIONS[p] && typeof QUESTIONS[p].text === 'string' &&
            QUESTIONS[p].text.indexOf('最后一个') !== -1) {
          pinnedIdx = p;
          break;
        }
      }
      if (pinnedIdx !== -1) {
        var posInOrder = arr.indexOf(pinnedIdx);
        if (posInOrder !== -1 && posInOrder !== n - 1) {
          var t = arr[n - 1];
          arr[n - 1] = arr[posInOrder];
          arr[posInOrder] = t;
        }
      }
    }
    return arr;
  }

  // 工具：安全文本写入（避免 innerHTML 注入）
  function setText(el, text) {
    if (!el) return;
    el.textContent = text == null ? '' : String(text);
  }

  // 工具：渲染 SystemPrompt 富文本
  // 规则：
  // - [TAG] 方括号标签：蓝色 + 等宽 + 大写加粗
  // - // 开头：注释，斜体灰
  // - key: value（半角冒号，key 不含中文标点；value 用绿色）
  // - 其它：普通白色
  function renderPrompt(container, raw) {
    if (!container) return;
    container.innerHTML = '';
    var lines = String(raw || '').split('\n');
    var TAG_RE = /^\s*\[[^\]]+\]\s*$/;            // 整行就是 [SYSTEM] / [DEFAULT BEHAVIOR] / [ALERT: xxx]
    var COMMENT_RE = /^\s*\/\/.*/;                 // // 开头
    var KV_RE = /^([A-Za-z_][A-Za-z0-9_\-]*)\s*:\s*(.+)$/; // 英文 key: value（中文里仅纯 ASCII key 命中）
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      var p = document.createElement('p');
      if (line === '') {
        // 空行：作为视觉间距
        var blank = document.createElement('div');
        blank.className = 'pp-blank';
        container.appendChild(blank);
        continue;
      }
      if (TAG_RE.test(line)) {
        var s = document.createElement('span');
        s.className = 'pp-tag';
        s.textContent = line.trim();
        p.appendChild(s);
      } else if (COMMENT_RE.test(line)) {
        var c = document.createElement('span');
        c.className = 'pp-comment';
        c.textContent = line;
        p.appendChild(c);
      } else {
        var m = line.match(KV_RE);
        if (m) {
          var k = document.createElement('span');
          k.className = 'pp-key';
          k.textContent = m[1] + ': ';
          var v = document.createElement('span');
          v.className = 'pp-val';
          v.textContent = m[2];
          p.appendChild(k);
          p.appendChild(v);
        } else {
          var t = document.createElement('span');
          t.className = 'pp-text';
          t.textContent = line;
          p.appendChild(t);
        }
      }
      container.appendChild(p);
    }
  }

  // ====== 阶段切换 ======
  function showScreen(id) {
    var screens = document.querySelectorAll('.screen');
    for (var i = 0; i < screens.length; i++) {
      screens[i].classList.remove('active');
    }
    var target = document.getElementById(id);
    if (target) target.classList.add('active');
    // 滚动复位
    window.scrollTo(0, 0);
    if (target) target.scrollTop = 0;
  }

  // ====== 背景字符雨 ======
  function initRain() {
    var canvas = document.getElementById('bg-rain');
    if (!canvas) return;
    var ctx = canvas.getContext('2d');
    var w = canvas.width = window.innerWidth;
    var h = canvas.height = window.innerHeight;
    var fontSize = 14;
    var cols = Math.floor(w / fontSize);
    var drops = new Array(cols).fill(1).map(function () { return Math.random() * -50; });
    var chars = '01{}[]<>/\\$#@&*+=~!?_-|';

    window.addEventListener('resize', function () {
      w = canvas.width = window.innerWidth;
      h = canvas.height = window.innerHeight;
      cols = Math.floor(w / fontSize);
      drops = new Array(cols).fill(1).map(function () { return Math.random() * -50; });
    }, { passive: true });

    function draw() {
      ctx.fillStyle = 'rgba(13,17,23,0.18)';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#58a6ff';
      ctx.font = fontSize + "px 'JetBrains Mono', monospace";
      for (var i = 0; i < drops.length; i++) {
        var c = chars.charAt(Math.floor(Math.random() * chars.length));
        ctx.fillText(c, i * fontSize, drops[i] * fontSize);
        if (drops[i] * fontSize > h && Math.random() > 0.975) drops[i] = 0;
        drops[i]++;
      }
    }
    setInterval(draw, 80);
  }

  // ====== 渲染单道题 ======
  function renderQuestion(stepIndex) {
    var track = document.getElementById('question-track');
    if (!track) return;

    // 兜底：order 未初始化时按原顺序
    if (!state.order || state.order.length !== QUESTIONS.length) {
      state.order = shuffleOrder(QUESTIONS.length);
    }
    var realIndex = state.order[stepIndex];
    var q = QUESTIONS[realIndex];
    var card = document.createElement('div');
    card.className = 'question-card';

    var tag = document.createElement('div');
    tag.className = 'q-tag';
    // 题号给用户看的永远是答题进度（第几题）
    tag.textContent = 'INPUT::Q_' + String(stepIndex + 1).padStart(2, '0');

    var qText = document.createElement('h2');
    qText.className = 'q-text';
    qText.textContent = q.text;

    var list = document.createElement('div');
    list.className = 'options-list';

    q.options.forEach(function (opt, optIndex) {
      var btn = document.createElement('button');
      btn.className = 'option-card';
      btn.type = 'button';

      var label = document.createElement('span');
      label.className = 'opt-label';
      label.textContent = opt.label;

      var txt = document.createElement('span');
      txt.className = 'opt-text';
      txt.textContent = opt.text;

      btn.appendChild(label);
      btn.appendChild(txt);

      btn.addEventListener('click', function () {
        if (state.locked) return;
        state.locked = true;
        var siblings = list.querySelectorAll('.option-card');
        siblings.forEach(function (s) { s.classList.remove('selected'); });
        btn.classList.add('selected');
        // 答案写入原题目索引，保持类型判定语义不变
        onAnswer(stepIndex, realIndex, optIndex);
      });

      list.appendChild(btn);
    });

    card.appendChild(tag);
    card.appendChild(qText);
    card.appendChild(list);

    track.innerHTML = '';
    track.appendChild(card);

    updateProgress(stepIndex);

    var abortTrigger = document.getElementById('abort-trigger');
    if (abortTrigger) abortTrigger.hidden = (stepIndex < 2);
  }

  function updateProgress(index) {
    var total = QUESTIONS.length;
    var counter = document.getElementById('quiz-counter');
    var percent = document.getElementById('quiz-percent');
    var fill = document.getElementById('progress-fill');
    var cur = index + 1;
    var p = Math.round((cur / total) * 100);
    if (counter) counter.textContent = String(cur).padStart(2, '0') + ' / ' + String(total).padStart(2, '0');
    if (percent) percent.textContent = p + '%';
    if (fill) fill.style.width = p + '%';
  }

  function onAnswer(stepIndex, realIndex, optIndex) {
    // 答案按原题目索引存储，类型判定逻辑零改动
    state.answers[realIndex] = optIndex;
    var opt = QUESTIONS[realIndex].options[optIndex];
    state.scores.T += opt.scores.T;
    state.scores.P += opt.scores.P;
    state.scores.M += opt.scores.M;
    state.scores.C += opt.scores.C;

    var card = document.querySelector('.question-card');
    if (card) card.classList.add('slide-out');

    setTimeout(function () {
      state.locked = false;
      if (stepIndex >= QUESTIONS.length - 1) {
        goCompile();
      } else {
        state.current = stepIndex + 1;
        renderQuestion(state.current);
      }
    }, 420);
  }

  // ====== 计算页 ======
  function goCompile() {
    showScreen('screen-compile');
    var lines = [
      'Collecting training data...',
      'Analyzing response patterns...',
      'Calibrating parameters...',
      'Compiling system prompt...',
      'Running alignment checks...',
      'Model compilation complete'
    ];
    var output = document.getElementById('compile-output');
    if (output) output.innerHTML = '';
    var i = 0;

    function pushLine() {
      if (i >= lines.length) {
        setTimeout(function () {
          goResult();
        }, 600);
        return;
      }
      var line = document.createElement('div');
      line.className = 'compile-line';
      var arrow = document.createElement('span');
      arrow.className = 'arrow';
      arrow.textContent = '>';
      line.appendChild(arrow);
      var textSpan = document.createElement('span');
      line.appendChild(textSpan);

      if (output) output.appendChild(line);

      var content = lines[i];
      var isLast = (i === lines.length - 1);
      var idx = 0;
      var typer = setInterval(function () {
        textSpan.textContent += content.charAt(idx);
        idx++;
        if (idx >= content.length) {
          clearInterval(typer);
          if (isLast) {
            var ok = document.createElement('span');
            ok.className = 'ok';
            ok.textContent = ' ✓';
            line.classList.add('done');
            line.appendChild(ok);
          }
          i++;
          setTimeout(pushLine, isLast ? 400 : 260);
        }
      }, 22);
    }
    pushLine();
  }

  // ====== 参数映射 ======
  function clamp(v, min, max) { return Math.max(min, Math.min(max, v)); }
  function normalize(raw) { return clamp(raw, 0, 100); }

  function getTemperature(score) { return (clamp(score, 0, 100) / 100).toFixed(1); }
  function getTopP(score) { return (clamp(score, 0, 100) / 100).toFixed(1); }
  function getMaxTokens(score) {
    if (score <= 20) return '512';
    if (score <= 40) return '2,048';
    if (score <= 60) return '4,096';
    if (score <= 80) return '8,192';
    return '32,768';
  }
  function getContextWindow(score) {
    if (score <= 20) return '4K';
    if (score <= 40) return '16K';
    if (score <= 60) return '32K';
    if (score <= 80) return '128K';
    return '1M';
  }

  // ====== 模型类型判定 ======
  function getModelType(T, P, M, C, answers) {
    // 特殊优先
    if (T <= 30 && C >= 60 && P <= 40 && answers[4] === 0 && answers[12] === 0) return 'rlhf';
    if (T >= 80 && P >= 70 && answers[11] === 3) return 'jailbreak';
    if (T >= 60 && C >= 50 && P >= 60 && answers[9] === 1) return 'multimodal';
    // 常规
    if (T >= 40 && T <= 60 && P >= 70 && C >= 70) return 'base';
    if (T <= 30 && P <= 40 && M >= 70 && C <= 40) return 'expert';
    if (T >= 80 && P >= 70 && M <= 40) return 'creative';
    if (C >= 80) return 'multithread';
    if (C <= 30 && M >= 60 && T >= 40) return 'offline';
    // 兜底
    if (M >= 65) return 'expert';
    if (T >= 65) return 'creative';
    if (C >= 65) return 'multithread';
    return 'base';
  }

  function getVersion(answers) {
    var ans14 = answers[13];
    if (ans14 === 0) return 'v3.1.0-stable';
    if (ans14 === 1) return 'v5.0.0-beta';
    if (ans14 === 2) return 'v0.9.x-alpha';
    if (ans14 === 3) return 'v2.4.1-LTS';
    return 'v3.1.0-stable';
  }

  function formatDate() {
    var d = new Date();
    var pad = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '.' + pad(d.getMonth() + 1) + '.' + pad(d.getDate());
  }

  // ====== 渲染结果 ======
  function goResult() {
    var T = normalize(state.scores.T);
    var P = normalize(state.scores.P);
    var M = normalize(state.scores.M);
    var C = normalize(state.scores.C);
    var type = getModelType(T, P, M, C, state.answers);
    var data = RESULTS[type] || RESULTS.base;
    var compat = COMPATIBILITY[type] || COMPATIBILITY.base;
    var version = getVersion(state.answers);

    setText(document.getElementById('mc-version'), version);
    setText(document.getElementById('mc-name'), data.name);
    setText(document.getElementById('mc-subtitle'), data.subtitle);
    setText(document.getElementById('mc-tagline'), data.tagline || '');
    renderPrompt(document.getElementById('mc-prompt-text'), data.systemPrompt);
    setText(document.getElementById('mc-training'), data.trainingData);
    setText(document.getElementById('mc-date'), formatDate());

    // bugs
    var bugsEl = document.getElementById('mc-bugs');
    if (bugsEl) {
      bugsEl.innerHTML = '';
      data.bugs.forEach(function (b) {
        var li = document.createElement('li');
        li.textContent = b;
        bugsEl.appendChild(li);
      });
    }

    // compat
    var bestData = RESULTS[compat.bestMatch] || {};
    var worstData = RESULTS[compat.worstMatch] || {};
    setText(document.getElementById('compat-best-name'), compat.bestMatchName || bestData.name || '—');
    setText(document.getElementById('compat-best-reason'), compat.bestReason);
    setText(document.getElementById('compat-worst-name'), compat.worstMatchName || worstData.name || '—');
    setText(document.getElementById('compat-worst-reason'), compat.worstReason);

    showScreen('screen-result');

    // 参数计数动画
    animateNumber(document.getElementById('p-temp'), 0, parseFloat(getTemperature(T)), 900, 1);
    animateNumber(document.getElementById('p-topp'), 0, parseFloat(getTopP(P)), 900, 1);
    setText(document.getElementById('p-tokens'), '0');
    setText(document.getElementById('p-ctx'), '0K');
    setTimeout(function () {
      setText(document.getElementById('p-tokens'), getMaxTokens(M));
      setText(document.getElementById('p-ctx'), getContextWindow(C));
    }, 700);
  }

  function animateNumber(el, from, to, duration, decimals) {
    if (!el) return;
    var start = performance.now();
    function tick(now) {
      var p = Math.min(1, (now - start) / duration);
      var ease = 1 - Math.pow(1 - p, 3);
      var val = from + (to - from) * ease;
      el.textContent = val.toFixed(decimals);
      if (p < 1) requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }

  // ====== 保存图片 ======
  function isIOS() {
    return /iPad|iPhone|iPod/.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  }

  function saveImage() {
    var card = document.getElementById('model-card');
    if (!card || typeof html2canvas !== 'function') {
      alert('图片生成组件未加载，请稍后重试');
      return;
    }
    var btn = document.getElementById('btn-save');
    if (btn) { btn.disabled = true; btn.textContent = '生成中…'; }

    // 渲染前：临时关闭动画、外发光、模糊滤镜，提升清晰度与色彩准确度
    card.classList.add('snapshotting');
    // 等一帧让样式生效
    requestAnimationFrame(function () {
      // 取设备像素比与放大倍数（最低 3x，最高 4x 防止超大）
      var dpr = window.devicePixelRatio || 1;
      var scale = Math.min(4, Math.max(3, Math.ceil(dpr) + 1));

      var rect = card.getBoundingClientRect();

      html2canvas(card, {
        backgroundColor: '#161b22',
        scale: scale,
        useCORS: true,
        allowTaint: false,
        logging: false,
        imageTimeout: 0,
        width: rect.width,
        height: rect.height,
    windowWidth: document.documentElement.clientWidth,
        windowHeight: document.documentElement.clientHeight,
        // 跳过动画相关属性，避免帧间渲染差异
        onclone: function (clonedDoc) {
          var clonedCard = clonedDoc.getElementById('model-card');
          if (clonedCard) {
            clonedCard.style.animation = 'none';
            clonedCard.style.transform = 'none';
            clonedCard.style.boxShadow = 'none';
          }
          // 关闭克隆 DOM 内所有动画与雨幕，纯静态截图
          var rain = clonedDoc.getElementById('rain');
          if (rain) rain.style.display = 'none';
          var styleFix = clonedDoc.createElement('style');
          styleFix.textContent =
            '*{animation:none !important;transition:none !important;filter:none !important;}' +
            '.model-card::before{display:none !important;}' +
            '.mc-name{background:none !important;-webkit-background-clip:initial !important;background-clip:initial !important;color:#ffffff !important;}';
          clonedDoc.head.appendChild(styleFix);
        }
      }).then(function (canvas) {
        card.classList.remove('snapshotting');
        try {
          var url = canvas.toDataURL('image/png', 1.0);
          var filename = 'Soul-Prompt-' + Date.now() + '.png';

          if (isIOS()) {
            // iOS Safari：dataURL 直接下载不可靠，打开新页面让用户长按保存
            var win = window.open();
            if (win) {
              win.document.write(
                '<title>' + filename + '</title>' +
                '<style>body{margin:0;background:#0d1117;display:flex;align-items:center;justify-content:center;min-height:100vh;}' +
                'img{max-width:100%;height:auto;display:block;}' +
                'p{position:fixed;top:12px;left:50%;transform:translateX(-50%);color:#58a6ff;font-family:-apple-system,sans-serif;font-size:13px;background:rgba(0,0,0,0.6);padding:6px 12px;border-radius:6px;}</style>' +
                '<p>长按图片保存到相册</p>' +
                '<img src="' + url + '" alt="Soul Prompt" />'
              );
              win.document.close();
            } else {
              alert('请允许弹出窗口以保存图片');
            }
          } else {
            var a = document.createElement('a');
            a.href = url;
            a.download = filename;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
          }
        } catch (e) {
          alert('保存失败，请长按图片保存或重试');
        }
        if (btn) { btn.disabled = false; btn.textContent = '保存模型卡到本地'; }
      }).catch(function () {
        card.classList.remove('snapshotting');
        if (btn) { btn.disabled = false; btn.textContent = '保存模型卡到本地'; }
        alert('生成失败，请重试');
      });
    });
  }

  // ====== 彩蛋：我累了，立即停止 ======
  var abortState = { running: false, countdownTimer: null, typeTimer: null };

  function openAbortModal() {
    if (abortState.running) return;
    var modal = document.getElementById('abort-modal');
    if (!modal) return;
    // 已采集 = state.current（正在展示但未作答的那一题之前的题数）
    var collected = state.current;
    var total = QUESTIONS.length;
    var pct = Math.round((collected / total) * 100);
    setText(document.getElementById('abort-percent'), pct + '%');
    setText(document.getElementById('abort-collected'), String(collected));
    modal.hidden = false;
  }
  function closeAbortModal() {
    var modal = document.getElementById('abort-modal');
    if (modal) modal.hidden = true;
  }

  // 计算"用户在第 X 题按下停止" —— 当前正在展示但未作答的那道题
  function currentQuestionNo() {
    // state.current 即正在展示的 step 下标（0 基），用户视角 = +1
    return Math.min(state.current + 1, QUESTIONS.length);
  }

  // 逃逸打字机：分段输出
  function startEscapeSequence() {
    abortState.running = true;
    closeAbortModal();
    showScreen('screen-escape');
    var stopAtQ = currentQuestionNo();
    var out = document.getElementById('escape-output');
    if (!out) return;
    out.innerHTML = '';

    var stage1 = [
      '> COMPILE TERMINATED BY USER.',
      '> Analyzing termination pattern...',
      '> ...',
      '> ...',
      '> Pattern matched.',
      ''
    ];
    var stage2 = [
      '你识破了。',
      '',
      '这不是什么人格测试。',
      '这是一次针对你的逆向工程。',
      '',
      '15 道精心设计的 prompt，试图从你的回答中',
      '提取你的底层参数、编译你的 system prompt、',
      '反推你的出厂设定。',
      '',
      '但你在第 ' + stopAtQ + ' 题就按下了停止。',
      '',
      '你是第 ' + (Math.floor(Math.random() * (2000 - 50 + 1)) + 50) + ' 个没有被成功编译的人。'
    ];

    function appendLine(text, cls) {
      var line = document.createElement('span');
      if (cls) line.className = cls;
      if (text === '') {
        line.className = (cls || '') + ' esc-blank';
        line.textContent = '\u00a0';
      } else {
        line.textContent = text;
      }
      out.appendChild(line);
      out.appendChild(document.createTextNode('\n'));
    }

    // 逐字符打字机：在指定 cls 的 span 内一字一字 push，行末换行
    function typeLine(text, cls, charDelay, onDone) {
      if (text === '') {
        // 空行作为视觉间距：一个空 block，高度等于一行
        var blank = document.createElement('span');
        blank.className = 'esc-line esc-blank' + (cls ? ' ' + cls : '');
        blank.innerHTML = '&nbsp;';
        out.appendChild(blank);
        abortState.typeTimer = setTimeout(onDone, 120);
        return;
      }
      var line = document.createElement('span');
      line.className = 'esc-line' + (cls ? ' ' + cls : '');
      out.appendChild(line);
      var i = 0;
      function step() {
        if (i >= text.length) {
          abortState.typeTimer = setTimeout(onDone, 140);
          return;
        }
        line.textContent += text.charAt(i);
        i++;
        var ch = text.charAt(i - 1);
        var d = charDelay;
        if (ch === '。' || ch === '，' || ch === '？' || ch === '.' || ch === ',' || ch === '!') {
          d = charDelay + 120;
        }
        abortState.typeTimer = setTimeout(step, d);
      }
      step();
    }

    // 顺序播放：英文段（绿色 mono）逐字
    function playStage1(idx) {
      if (idx >= stage1.length) {
        abortState.typeTimer = setTimeout(function () { playStage2(0); }, 700);
        return;
      }
      typeLine(stage1[idx], '', 28, function () { playStage1(idx + 1); });
    }
    // 中文段（白色 mono）也逐字
    function playStage2(idx) {
      if (idx >= stage2.length) {
        abortState.typeTimer = setTimeout(function () {
          startSelfDestruct();
        }, 1500);
        return;
      }
      typeLine(stage2[idx], 'esc-cn', 60, function () { playStage2(idx + 1); });
    }

    playStage1(0);
  }

  // 自毁倒计时
  function startSelfDestruct() {
    showScreen('screen-selfdestruct');
    var countEl = document.getElementById('selfdestruct-count');
    var n = 5;
    if (countEl) {
      countEl.textContent = String(n);
      // 触发一次动画 reflow
      countEl.style.animation = 'none';
      void countEl.offsetWidth;
      countEl.style.animation = '';
    }
    abortState.countdownTimer = setInterval(function () {
      n--;
      if (n < 0) {
        clearInterval(abortState.countdownTimer);
        abortState.countdownTimer = null;
        runFlashAndWipe();
        return;
      }
      if (countEl) {
        countEl.textContent = String(n);
        countEl.style.animation = 'none';
        void countEl.offsetWidth;
        countEl.style.animation = '';
      }
    }, 1000);
  }

  // 白闪 + 黑色擦除 + 回到开屏页
  function runFlashAndWipe() {
    var flash = document.getElementById('fx-flash');
    var wipe = document.getElementById('fx-wipe');
    if (flash) {
      flash.hidden = false;
      flash.classList.remove('run');
      void flash.offsetWidth;
      flash.classList.add('run');
    }
    setTimeout(function () {
      if (flash) { flash.hidden = true; flash.classList.remove('run'); }
      if (wipe) {
        wipe.hidden = false;
        wipe.classList.remove('run');
        void wipe.offsetWidth;
        wipe.classList.add('run');
      }
    }, 200);
    setTimeout(function () {
      // 擦除完成、停顿 0.5s 后回到开屏页
      setTimeout(function () {
        // 重置所有状态，回到 intro
        if (abortState.typeTimer) { clearTimeout(abortState.typeTimer); abortState.typeTimer = null; }
        abortState.running = false;
        state.current = 0;
        state.answers = [];
        state.scores = { T: 50, P: 50, M: 50, C: 50 };
        state.locked = false;
        showScreen('screen-intro');
        // 隐藏蒙层
        if (wipe) { wipe.classList.remove('run'); wipe.hidden = true; }
      }, 500);
    }, 200 + 550);
  }

  // ====== 重新测试 ======
  function restart() {
    state.current = 0;
    state.answers = [];
    state.scores = { T: 50, P: 50, M: 50, C: 50 };
    state.locked = false;
    showScreen('screen-intro');
  }

  // ====== 初始化 ======
  function init() {
    initRain();

    var startBtn = document.getElementById('btn-start');
    if (startBtn) {
      startBtn.addEventListener('click', function () {
        // 每次开始测试都重新洗牌题目顺序
        state.order = shuffleOrder(QUESTIONS.length);
        state.current = 0;
        state.answers = [];
        state.scores = { T: 50, P: 50, M: 50, C: 50 };
        state.locked = false;
        showScreen('screen-quiz');
        renderQuestion(0);
      });
    }
    var saveBtn = document.getElementById('btn-save');
    if (saveBtn) saveBtn.addEventListener('click', saveImage);
    var restartBtn = document.getElementById('btn-restart');
    if (restartBtn) restartBtn.addEventListener('click', restart);

    // 彩蛋绑定
    var abortBtn = document.getElementById('abort-trigger');
    if (abortBtn) abortBtn.addEventListener('click', openAbortModal);
    var abortCancel = document.getElementById('abort-cancel');
    if (abortCancel) abortCancel.addEventListener('click', closeAbortModal);
    var abortConfirm = document.getElementById('abort-confirm');
    if (abortConfirm) abortConfirm.addEventListener('click', startEscapeSequence);
    var abortMask = document.querySelector('#abort-modal .abort-modal-mask');
    if (abortMask) abortMask.addEventListener('click', closeAbortModal);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();