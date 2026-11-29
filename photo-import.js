// Positions are fractions of the printed grid, excluding its header.
const academyColumns = [
  ['날짜', 0.026, 0.076],
  ['Vitamin Test', 0.564, 0.645],
  ['MVA', 0.736, 0.813],
  ['Phonics Island', 0.815, 0.901],
  ['LangCon Island', 0.904, 1],
];

function photoPoint(corners, x, y) {
  const [a, b, c, d] = corners;
  return [0, 1].map((i) => (1 - y) * ((1 - x) * a[i] + x * b[i]) + y * ((1 - x) * d[i] + x * c[i]));
}

function photoCanvas(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function straightenPhoto(source, corners) {
  const points = corners.map(([x, y]) => [x * source.width, y * source.height]);
  const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const cropWidth = (distance(points[0], points[1]) + distance(points[3], points[2])) / 2;
  const cropHeight = (distance(points[0], points[3]) + distance(points[1], points[2])) / 2;
  const scale = Math.min(3600 / Math.max(cropWidth, cropHeight), Math.max(1, 1800 / cropWidth));
  const width = Math.max(1, Math.round(cropWidth * scale));
  const output = photoCanvas(width, Math.max(1, Math.round(cropHeight * scale)));
  const ctx = output.getContext('2d');
  // Map narrow strips along the photographed table, including tilted rows.
  const input = source.getContext('2d').getImageData(0, 0, source.width, source.height);
  const pixels = ctx.createImageData(output.width, output.height);
  for (let y = 0; y < output.height; y++) {
    const left = photoPoint(points, 0, y / output.height);
    const right = photoPoint(points, 1, y / output.height);
    for (let x = 0; x < width; x++) {
      const sx = Math.min(
        source.width - 1,
        Math.max(0, Math.round(left[0] + ((right[0] - left[0]) * x) / width)),
      );
      const sy = Math.min(
        source.height - 1,
        Math.max(0, Math.round(left[1] + ((right[1] - left[1]) * x) / width)),
      );
      const from = (sy * source.width + sx) * 4,
        to = (y * width + x) * 4;
      const gray = (input.data[from] * 3 + input.data[from + 1] * 6 + input.data[from + 2]) / 10;
      const contrast = (gray - 128) * 1.25 + 145;
      pixels.data[to] = pixels.data[to + 1] = pixels.data[to + 2] = contrast;
      pixels.data[to + 3] = 255;
    }
  }
  ctx.putImageData(pixels, 0, 0);
  return output;
}

// Little Spark cards place the headword and definition above the example.
const vocabularyFields = [
  { key: 'word', language: 'eng', left: 0.345, right: 0.76 },
  { key: 'meaning', language: 'kor', left: 0.795, right: 0.98 },
];
const vocabularyHeading = { top: 0.10, bottom: 0.43 };

function vocabularyText(key, { text, confidence }) {
  const value = text.trim().normalize('NFC');
  if (confidence < 50) return '';
  if (key === 'word') {
    if (value.length === 1 && confidence < 85) return '';
    return /^(?:[ai]|[a-z]{2,})(?:[-'][a-z]+)*$/i.test(value) ? value : '';
  }
  return /^[가-힣][가-힣 ,·/()]*$/.test(value) ? value : '';
}

async function recognizePhoto(grid, rows, pages, schedule, progress) {
  const { default: ocr } = await import(
    'https://cdn.jsdelivr.net/npm/tesseract.js@6.0.1/dist/tesseract.esm.min.js'
  );
  const worker = await ocr.createWorker('eng', 1, {
    workerPath: 'https://cdn.jsdelivr.net/npm/tesseract.js@6.0.1/dist/worker.min.js',
    corePath: 'https://cdn.jsdelivr.net/npm/tesseract.js-core@6.0.0',
  });
  try {
    await worker.setParameters({ tessedit_pageseg_mode: '11' });
    if (schedule) {
      const result = Array.from({ length: rows }, () => Array(academyColumns.length).fill(''));
      for (const [i, [name, start, end]] of academyColumns.entries()) {
        progress(name + ' 읽는 중…');
        const { data } = await worker.recognize(
          grid,
          {
            rectangle: {
              left: Math.floor(start * grid.width),
              top: 0,
              width: Math.floor((end - start) * grid.width),
              height: grid.height,
            },
          },
          { blocks: true },
        );
        for (const block of data.blocks || [])
          for (const para of block.paragraphs)
            for (const line of para.lines) {
              const row = Math.min(
                rows - 1,
                Math.floor((((line.bbox.y0 + line.bbox.y1) * 0.5) / grid.height) * rows),
              );
              const text = line.text.trim().replace(/\b(ls|fs)(?=\b|\d)/gi, code => code.toUpperCase())
                .replace(/\b(LS|FS)(?=\d)/g, '$1 ');
              result[row][i] = (result[row][i] + ' ' + text).trim();
            }
      }
      return result;
    }
    const result = Array.from({ length: rows * pages }, () => ({ word: '', meaning: '' }));
    const width = grid.width / pages;
    const height = grid.height / rows;
    for (const { key, language, left, right } of vocabularyFields) {
      if (language !== 'eng') await worker.reinitialize(language, 1);
      await worker.setParameters({ tessedit_pageseg_mode: '7' });
      for (const [index, item] of result.entries()) {
        progress((index + 1) + ' / ' + result.length + (key === 'word' ? ' 영어 읽는 중…' : ' 뜻 읽는 중…'));
        const page = Math.floor(index / rows);
        const row = index % rows;
        const { data } = await worker.recognize(grid, {
          rectangle: {
            left: Math.floor((page + left) * width),
            top: Math.floor((row + vocabularyHeading.top) * height),
            width: Math.floor((right - left) * width),
            height: Math.floor((vocabularyHeading.bottom - vocabularyHeading.top) * height),
          },
        });
        item[key] = vocabularyText(key, data);
      }
    }
    return result;
  } finally {
    await worker.terminate();
  }
}

// Two file inputs keep gallery selection available on Android devices that honor capture.
function mountPhotoImport(host, schedule, receive) {
  const add = (tag, text = '', parent = host) => {
    const node = document.createElement(tag);
    node.textContent = text;
    parent.append(node);
    return node;
  };
  const tools = add('div');
  const panel = add('fieldset');
  panel.hidden = true;
  add('legend', '사진 범위 맞추기', panel);
  add(
    'p',
    schedule
      ? '표 제목을 빼고 첫 날짜 행부터 마지막 행까지 표 전체의 네 모서리를 맞춰 주세요.'
      : '제목을 빼고 단어 카드 전체에 네 모서리를 맞춰 주세요. 분홍색 상자가 영어 단어와 뜻을 각각 감싸도록 맞춰 주세요. 한쪽만 찍었다면 1쪽을 선택하세요.',
    panel,
  );
  const number = (name, value, max) => {
    const label = add('label', name + ' ', panel),
      input = add('input', '', label);
    input.type = 'number';
    input.min = 1;
    input.max = max;
    input.value = value;
    input.style.width = '4em';
    return input;
  };
  const rows = number(schedule ? '날짜 행 수' : '한 쪽의 단어 수', schedule ? 17 : 4, schedule ? 31 : 16);
  const pages = schedule ? null : number('쪽 수', 2, 2);
  const preview = add('canvas', '', panel);
  preview.style.cssText =
    'display:block;width:100%;max-width:640px;height:auto;touch-action:none;margin:8px 0';
  add('small', '가까운 모서리를 누르거나 끌어서 조정하세요.', panel);
  const run = add('button', '사진 읽기', panel);
  run.type = 'button';
  const status = add('p');
  status.setAttribute('role', 'status');
  let source,
    corners,
    drag = null,
    busy = false,
    selection = 0;
  function draw() {
    if (!source) return;
    const ctx = preview.getContext('2d'),
      w = preview.width,
      h = preview.height;
    ctx.drawImage(source, 0, 0, w, h);
    const line = (a, b) => {
      ctx.beginPath();
      ctx.moveTo(a[0] * w, a[1] * h);
      ctx.lineTo(b[0] * w, b[1] * h);
      ctx.stroke();
    };
    ctx.strokeStyle = '#0066aa';
    ctx.lineWidth = 2;
    const count = Math.min(+rows.max, Math.max(1, +rows.value));
    for (let i = 0; i <= count; i++)
      line(photoPoint(corners, 0, i / count), photoPoint(corners, 1, i / count));
    const guides = schedule
      ? academyColumns.flatMap((c) => c.slice(1))
      : [0, ...(+pages.value === 2 ? [0.5] : []), 1];
    for (const x of guides) line(photoPoint(corners, x, 0), photoPoint(corners, x, 1));
    if (!schedule) {
      ctx.strokeStyle = '#b22770';
      for (let page = 0; page < +pages.value; page++)
        for (let row = 0; row < count; row++)
          for (const {left, right} of vocabularyFields) {
            const x1 = (page + left) / +pages.value, x2 = (page + right) / +pages.value;
            const y1 = (row + vocabularyHeading.top) / count, y2 = (row + vocabularyHeading.bottom) / count;
            const a = photoPoint(corners, x1, y1), b = photoPoint(corners, x2, y1);
            const c = photoPoint(corners, x2, y2), d = photoPoint(corners, x1, y2);
            line(a, b); line(b, c); line(c, d); line(d, a);
          }
    }
    ctx.fillStyle = '#d32865';
    for (const [x, y] of corners) {
      ctx.beginPath();
      ctx.arc(x * w, y * h, 8, 0, 2 * Math.PI);
      ctx.fill();
    }
  }
  rows.oninput = draw;
  if (pages) pages.oninput = draw;
  function point(e) {
    const r = preview.getBoundingClientRect();
    return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height].map((v) =>
      Math.min(1, Math.max(0, v)),
    );
  }
  preview.onpointerdown = (e) => {
    if (busy) return;
    const [x, y] = point(e);
    const distances = corners.map(([a, b]) => Math.hypot((a - x) * preview.width, (b - y) * preview.height));
    drag = distances.indexOf(Math.min(...distances));
    preview.setPointerCapture(e.pointerId);
    corners[drag] = [x, y];
    draw();
  };
  preview.onpointermove = (e) => {
    if (drag !== null) {
      corners[drag] = point(e);
      draw();
    }
  };
  preview.onpointerup = preview.onpointercancel = () => {
    drag = null;
  };
  async function showPhoto(url) {
    const revision = ++selection;
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      if (revision !== selection) return;
      const scale = Math.min(1, 4200 / Math.max(image.width, image.height));
      source = photoCanvas(
        Math.max(1, Math.round(image.width * scale)),
        Math.max(1, Math.round(image.height * scale)),
      );
      source.getContext('2d').drawImage(image, 0, 0, source.width, source.height);
      preview.width = 640;
      preview.height = Math.round((640 * source.height) / source.width);
      corners = schedule
        ? [
            [0.12, 0.27],
            [0.96, 0.26],
            [0.97, 0.79],
            [0.1, 0.8],
          ]
        : [
            [0.07, 0.12],
            [0.98, 0.12],
            [0.98, 0.92],
            [0.07, 0.92],
          ];
      panel.hidden = false;
      status.textContent = '';
      draw();
    } catch {
      status.textContent = '사진을 열 수 없어요. JPG 또는 PNG 사진을 선택해 주세요.';
    }
  }

  for (const camera of [true, false]) {
    const input = add('input', '', tools);
    input.type = 'file';
    input.accept = camera ? 'image/jpeg' : 'image/*';
    input.hidden = true;
    if (camera) input.setAttribute('capture', 'environment');
    const button = add('button', camera ? '사진 찍기' : '사진 선택', tools);
    button.type = 'button';
    button.onclick = () => {
      if (busy) return;
      if (!window.ribbonRequestPhoto) {
        input.click();
        return;
      }
      if (window.ribbonRequestPhoto(camera, async ({ status: result, value }) => {
        status.textContent = '';
        if (result === 'ok') await showPhoto(value);
        else if (result === 'error') status.textContent = value;
      })) status.textContent = camera ? '카메라에서 사진을 찍어 주세요.' : '사진을 골라 주세요.';
    };
    input.onchange = async () => {
      const file = input.files[0];
      if (!file) return;
      const url = URL.createObjectURL(file);
      try {
        await showPhoto(url);
      } finally {
        URL.revokeObjectURL(url);
        if (input.files[0] === file) input.value = '';
      }
    };
  }
  run.onclick = async () => {
    if (
      busy ||
      !source ||
      !rows.checkValidity() ||
      !+rows.value ||
      (pages && (!pages.checkValidity() || !+pages.value))
    )
      return;
    const turns = corners.map(([x, y], i) => {
      const [bx, by] = corners[(i + 1) % 4],
        [cx, cy] = corners[(i + 2) % 4];
      return (bx - x) * (cy - by) - (by - y) * (cx - bx);
    });
    if (turns.some((area) => area < 0.002)) {
      status.textContent = '네 모서리가 겹쳤어요. 파란 선이 표를 따라가도록 다시 맞춰 주세요.';
      return;
    }
    busy = true;
    panel.disabled = true;
    tools.querySelectorAll('button').forEach((b) => (b.disabled = true));
    status.textContent = '글자 인식 준비 중… 처음에는 인터넷 연결이 필요해요.';
    try {
      const result = await recognizePhoto(
        straightenPhoto(source, corners),
        +rows.value,
        pages ? +pages.value : 1,
        schedule,
        (s) => (status.textContent = s),
      );
      const hasText = schedule ? result.some(row => row.some(Boolean))
        : result.some(item => item.word || item.meaning);
      if (!hasText) {
        status.textContent = '읽은 글자가 없어요. 표나 단어장을 화면에 가득 담고 모서리를 다시 맞춰 주세요.';
        return;
      }
      receive(result);
      status.textContent = '읽은 내용을 확인하고 틀리거나 빠진 칸을 고친 뒤 저장해 주세요.';
    } catch {
      status.textContent = '사진을 읽지 못했어요. 인터넷 연결과 사진 범위를 확인한 뒤 다시 시도해 주세요.';
    } finally {
      busy = false;
      panel.disabled = false;
      tools.querySelectorAll('button').forEach((b) => (b.disabled = false));
    }
  };
}
