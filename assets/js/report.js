/* =====================================================================
   v2 · 성적표 이미지 (Canvas 1080×1350 → PNG 다운로드)
   ---------------------------------------------------------------------
   · 외부 이미지를 쓰지 않는다 (YouTube 썸네일은 CORS 오염으로 toDataURL 실패)
     → 캔버스가 오염되지 않아 어디서든 저장이 된다.
   · 처방전은 1순위 한 줄만 담는다 (잠금 해제 전에도 안전한 무료 정보).
   ===================================================================== */
(function (root) {
  'use strict';

  var W = 1080, H = 1350;
  var FONT = '"Pretendard","Apple SD Gothic Neo","Malgun Gothic","Noto Sans KR","Segoe UI",sans-serif';
  var GRADE_COLOR = { S: '#7C3AED', A: '#0E9F6E', B: '#2563EB', C: '#D97706', D: '#DC2626' };

  function font(size, weight) { return (weight || 700) + ' ' + size + 'px ' + FONT; }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function fmt(n) {
    n = Math.round(Number(n) || 0);
    if (Math.abs(n) >= 100000000) return (n / 100000000).toFixed(1).replace(/\.0$/, '') + '억';
    if (Math.abs(n) >= 10000) return (n / 10000).toFixed(1).replace(/\.0$/, '') + '만';
    return n.toLocaleString('ko-KR');
  }

  function ellipsis(ctx, text, maxWidth) {
    var s = String(text || '');
    if (ctx.measureText(s).width <= maxWidth) return s;
    while (s.length > 1 && ctx.measureText(s + '…').width > maxWidth) s = s.slice(0, -1);
    return s + '…';
  }

  /* 여러 줄로 감싸 최대 maxLines 줄까지 */
  function wrap(ctx, text, x, y, maxWidth, lineHeight, maxLines) {
    var words = String(text || '').split(/\s+/).filter(Boolean);
    var line = '', lines = [];
    for (var i = 0; i < words.length; i++) {
      var test = line ? line + ' ' + words[i] : words[i];
      if (ctx.measureText(test).width > maxWidth && line) {
        lines.push(line);
        line = words[i];
        if (lines.length >= maxLines) break;
      } else {
        line = test;
      }
    }
    if (line && lines.length < maxLines) lines.push(line);
    lines.slice(0, maxLines).forEach(function (l, idx) {
      ctx.fillText(l, x, y + idx * lineHeight);
    });
    return y + (lines.length ? lines.length * lineHeight : lineHeight);
  }

  function render(r, ch, opts) {
    opts = opts || {};
    var canvas = root.document.createElement('canvas');
    canvas.width = W; canvas.height = H;
    var ctx = canvas.getContext('2d');

    /* 배경 */
    var g = ctx.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, '#0F1E36');
    g.addColorStop(0.55, '#152746');
    g.addColorStop(1, '#231B3C');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(255,46,91,0.22)';
    ctx.beginPath(); ctx.arc(980, 60, 190, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(76,124,240,0.18)';
    ctx.beginPath(); ctx.arc(60, 1240, 220, 0, Math.PI * 2); ctx.fill();

    /* 헤더 */
    ctx.fillStyle = '#FFFFFF';
    ctx.font = font(44, 800);
    ctx.fillText('쇼츠닥터', 72, 108);
    ctx.font = font(22, 500);
    ctx.fillStyle = '#93A7C4';
    ctx.fillText('ShortsDoctor · 유튜브 쇼츠 무료 진단', 72, 148);

    var today = new Date();
    var dateStr = today.getFullYear() + '.' + (today.getMonth() + 1) + '.' + today.getDate();
    ctx.textAlign = 'right';
    ctx.fillStyle = '#93A7C4';
    ctx.font = font(22, 600);
    ctx.fillText(dateStr + ' 진단', W - 72, 108);
    ctx.textAlign = 'left';

    /* 흰 카드 */
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.35)';
    ctx.shadowBlur = 40;
    ctx.shadowOffsetY = 16;
    ctx.fillStyle = '#FFFFFF';
    roundRect(ctx, 56, 196, W - 112, 1010, 44);
    ctx.fill();
    ctx.restore();

    /* 채널 */
    ctx.fillStyle = '#0F1E36';
    ctx.font = font(50, 800);
    var title = ellipsis(ctx, ch.title || '내 채널', 860);
    ctx.fillText(title, 104, 292);

    ctx.font = font(24, 500);
    ctx.fillStyle = '#6B7B90';
    var meta = '구독자 ' + (ch.subs ? fmt(ch.subs) + '명' : '비공개') +
      '  ·  최근 쇼츠 ' + r.counts.recent + '개 분석';
    ctx.fillText(meta, 104, 336);

    ctx.strokeStyle = '#E7EDF5';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(104, 372); ctx.lineTo(W - 104, 372); ctx.stroke();

    /* 점수 링 */
    var cx = 300, cy = 540, rad = 118;
    var total = r.score.total, grade = r.score.grade;
    ctx.lineWidth = 26;
    ctx.strokeStyle = '#EDF2F8';
    ctx.beginPath(); ctx.arc(cx, cy, rad, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = GRADE_COLOR[grade] || '#0F1E36';
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(cx, cy, rad, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0, Math.min(100, total)) / 100);
    ctx.stroke();
    ctx.lineCap = 'butt';

    ctx.textAlign = 'center';
    ctx.fillStyle = '#0F1E36';
    ctx.font = font(112, 800);
    ctx.fillText(String(total), cx, cy + 28);
    ctx.font = font(26, 600);
    ctx.fillStyle = '#8A99AC';
    ctx.fillText('/ 100', cx, cy + 74);
    ctx.textAlign = 'left';

    /* 요약 문구 */
    var sx = 490;
    ctx.fillStyle = GRADE_COLOR[grade] || '#0F1E36';
    ctx.font = font(27, 800);
    ctx.fillText(grade + '등급 · ' + gradeLabel(grade), sx, 432);
    ctx.fillStyle = '#4A5B72';
    ctx.font = font(23, 500);
    wrap(ctx, r.score.summary || '', sx, 478, 470, 34, 4);

    /* KPI 2×2 */
    var k = r.kpis;
    var kpis = [
      { label: '떡상배율 (상위 3개 평균)', value: k.outlierTop3.toFixed(1) + '배', sub: '최고 ' + k.outlierTop.toFixed(1) + '배' },
      { label: '참여율 (좋아요+댓글)', value: (k.engagement * 100).toFixed(1) + '%', sub: '상위권 기준 6%' },
      { label: '주당 업로드 (30일)', value: k.weekly.toFixed(1) + '편', sub: '마지막 ' + (k.lastUploadDays < 9000 ? k.lastUploadDays + '일 전' : '-') },
      { label: '중앙 조회수', value: fmt(k.medianViews) + '회', sub: '구독자 대비 ' + Math.round((k.reach || 0) * 100) + '%' }
    ];
    var gx = 104, gy = 700, gw = (W - 208 - 28) / 2, gh = 122;
    kpis.forEach(function (it, i) {
      var x = gx + (i % 2) * (gw + 28);
      var y = gy + Math.floor(i / 2) * (gh + 20);
      ctx.fillStyle = '#F5F8FC';
      roundRect(ctx, x, y, gw, gh, 22);
      ctx.fill();
      ctx.fillStyle = '#6B7B90';
      ctx.font = font(21, 600);
      ctx.fillText(it.label, x + 26, y + 38);
      ctx.fillStyle = '#0F1E36';
      ctx.font = font(42, 800);
      ctx.fillText(it.value, x + 26, y + 88);
      ctx.fillStyle = '#8A99AC';
      ctx.font = font(18, 500);
      ctx.textAlign = 'right';
      ctx.fillText(it.sub, x + gw - 24, y + 88);
      ctx.textAlign = 'left';
    });

    /* 1순위 처방 */
    var rx = (r.prescriptions && r.prescriptions[0]) || null;
    ctx.fillStyle = '#FFF1F4';
    roundRect(ctx, 104, 966, W - 208, 170, 24);
    ctx.fill();
    ctx.fillStyle = '#FF2E5B';
    ctx.font = font(22, 800);
    ctx.fillText('1순위 처방  ' + (rx ? rx.tag : '유지'), 132, 1010);
    ctx.fillStyle = '#0F1E36';
    ctx.font = font(30, 800);
    var rxTitle = rx ? rx.title : '지금 구조를 유지하며 상위 영상만 강화하세요';
    if (ctx.measureText(rxTitle).width > W - 270) {
      ctx.font = font(26, 800);
      wrap(ctx, rxTitle, 132, 1052, W - 264, 36, 2);
    } else {
      ctx.fillText(rxTitle, 132, 1058);
    }

    /* 카드 푸터 */
    ctx.textAlign = 'center';
    ctx.fillStyle = '#8A99AC';
    ctx.font = font(21, 600);
    ctx.fillText('쇼츠닥터 무료 진단 · 채널 주소만 넣으면 5초', W / 2, 1180);

    /* 하단 워터마크 */
    ctx.fillStyle = '#FFFFFF';
    ctx.font = font(26, 800);
    ctx.fillText('mepeulho-netizen.github.io/shortsdoctor', W / 2, 1272);
    ctx.fillStyle = '#7E93B4';
    ctx.font = font(19, 500);
    ctx.fillText('YouTube 공식 API 공개 데이터 기반 참고 지표 · 유튜브 공식 평가가 아닙니다', W / 2, 1308);
    ctx.textAlign = 'left';

    return canvas;
  }

  function gradeLabel(g) {
    return ({ S: '최상위 구간입니다', A: '우수한 상태입니다', B: '보통 · 한두 축만 손보면 됩니다', C: '미흡 · 병목을 먼저 처리하세요', D: '위험 · 기획부터 다시' })[g] || '';
  }

  function toBlob(canvas) {
    return new Promise(function (resolve, reject) {
      if (canvas.toBlob) {
        canvas.toBlob(function (b) { b ? resolve(b) : reject(new Error('이미지를 만들지 못했습니다.')); }, 'image/png');
      } else {
        reject(new Error('이 브라우저는 이미지 저장을 지원하지 않습니다.'));
      }
    });
  }

  function fileName(ch) {
    var d = new Date();
    var stamp = '' + d.getFullYear() + ('0' + (d.getMonth() + 1)).slice(-2) + ('0' + d.getDate()).slice(-2);
    var name = String((ch && ch.title) || '채널').replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 24);
    return '쇼츠닥터_성적표_' + name + '_' + stamp + '.png';
  }

  function save(canvas, ch) {
    return toBlob(canvas).then(function (blob) {
      var url = URL.createObjectURL(blob);
      var a = root.document.createElement('a');
      a.href = url;
      a.download = fileName(ch);
      a.style.display = 'none';
      root.document.body.appendChild(a);
      a.click();
      setTimeout(function () {
        root.document.body.removeChild(a);
        URL.revokeObjectURL(url);
      }, 4000);
      return { ok: true, filename: fileName(ch) };
    });
  }

  /* 미리보기용 dataURL (모달에서 길게 눌러 저장하는 경로) */
  function dataUrl(canvas) {
    try { return canvas.toDataURL('image/png'); } catch (e) { return ''; }
  }

  root.SD_REPORT = { render: render, save: save, toBlob: toBlob, dataUrl: dataUrl, fileName: fileName, W: W, H: H };
})(typeof window !== 'undefined' ? window : globalThis);
