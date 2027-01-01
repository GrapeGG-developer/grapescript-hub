  /* ------------------------------------------------------------ Нейро-ЛМ
     Настоящая языковая модель на символах: контекст 6 → 32 tanh → softmax.
     Обучение — обратное распространение с Adam, проход по всему тексту.
     Ничего не имитируется: веса реально меняются, ошибка реально падает. */
  const Neuro = {
    ctx: 6,
    hidden: 32,
    vocab: [],
    index: {},
    text: '',
    W1: null, b1: null, W2: null, b2: null,
    m: {}, v: {},
    t: 0,
    epoch: 0,
    loss: 0,
    best: Infinity,
    steps: 0,
    history: [],
    running: false,
    x: null,

    params() {
      return this.W1 ? this.W1.length + this.b1.length + this.W2.length + this.b2.length : 0;
    },

    build(text) {
      this.text = String(text || '').replace(/\r\n?/g, '\n').slice(0, 200000);
      const chars = Array.from(new Set(this.text.split(''))).sort();
      this.vocab = chars;
      this.index = {};
      chars.forEach((c, i) => { this.index[c] = i; });
      const V = Math.max(2, chars.length);
      const H = this.hidden;
      const C = this.ctx;
      this.W1 = new Float32Array(C * V * H);
      this.b1 = new Float32Array(H);
      this.W2 = new Float32Array(H * V);
      this.b2 = new Float32Array(V);
      const s1 = Math.sqrt(2 / (C * V));
      const s2 = Math.sqrt(1 / H);
      for (let i = 0; i < this.W1.length; i++) this.W1[i] = (Math.random() * 2 - 1) * s1;
      for (let i = 0; i < this.W2.length; i++) this.W2[i] = (Math.random() * 2 - 1) * s2;
      this.m = { W1: new Float32Array(this.W1.length), b1: new Float32Array(H), W2: new Float32Array(this.W2.length), b2: new Float32Array(V) };
      this.v = { W1: new Float32Array(this.W1.length), b1: new Float32Array(H), W2: new Float32Array(this.W2.length), b2: new Float32Array(V) };
      this.x = new Int32Array(C);
      this.t = 0;
      this.epoch = 0;
      this.loss = 0;
      this.best = Infinity;
      this.steps = 0;
      this.history = [];
      return { vocab: V, params: this.params() };
    },

    halted: false,

    /** Один пример: контекст из pos символов → символ pos+ctx. Обновляет веса (Adam). */
    learn(pos, lr = 0.01) {
      const { ctx, hidden: H, index, text, x } = this;
      const V = this.vocab.length;
      const tIdx = index[text[pos + ctx]];
      if (tIdx === undefined) return null;
      for (let c = 0; c < ctx; c++) x[c] = index[text[pos + c]] ?? 0;

      const h = new Float32Array(H);
      for (let i = 0; i < H; i++) h[i] = this.b1[i];
      for (let c = 0; c < ctx; c++) {
        const off = (c * V + x[c]) * H;
        for (let i = 0; i < H; i++) h[i] += this.W1[off + i];
      }
      for (let i = 0; i < H; i++) h[i] = Math.tanh(h[i]);

      const logits = new Float32Array(V);
      for (let v = 0; v < V; v++) logits[v] = this.b2[v];
      for (let i = 0; i < H; i++) {
        const hv = h[i];
        if (!hv) continue;
        const off = i * V;
        for (let v = 0; v < V; v++) logits[v] += this.W2[off + v] * hv;
      }
      let max = -Infinity;
      for (let v = 0; v < V; v++) if (logits[v] > max) max = logits[v];
      let sum = 0;
      const p = new Float32Array(V);
      for (let v = 0; v < V; v++) { p[v] = Math.exp(logits[v] - max); sum += p[v]; }
      if (!(sum > 0) || !isFinite(sum)) return null;
      for (let v = 0; v < V; v++) p[v] /= sum;
      const loss = -Math.log(Math.max(p[tIdx], 1e-9));
      if (!isFinite(loss)) return null;

      // градиент softmax + кросс-энтропия
      p[tIdx] -= 1;
      this.t++;
      const b1 = 0.9, b2 = 0.999, eps = 1e-8;
      const corr = Math.sqrt(1 - Math.pow(b2, this.t)) / (1 - Math.pow(b1, this.t));
      const M = this.m, Vv = this.v;
      const upd = (W, Mm, Vv2, i, g) => {
        if (g > 1) g = 1; else if (g < -1) g = -1;
        Mm[i] = b1 * Mm[i] + (1 - b1) * g;
        Vv2[i] = b2 * Vv2[i] + (1 - b2) * g * g;
        W[i] -= lr * corr * Mm[i] / (Math.sqrt(Vv2[i]) + eps);
      };

      // скрытый слой
      const dh = new Float32Array(H);
      for (let i = 0; i < H; i++) {
        const off = i * V;
        let g = 0;
        for (let v = 0; v < V; v++) {
          const d = p[v];
          if (!d) continue;
          g += this.W2[off + v] * d;
          upd(this.W2, M.W2, Vv.W2, off + v, d * h[i]);
        }
        dh[i] = g * (1 - h[i] * h[i]);
      }
      for (let v = 0; v < V; v++) upd(this.b2, M.b2, Vv.b2, v, p[v]);
      for (let i = 0; i < H; i++) {
        const d = dh[i];
        if (!d || !isFinite(d)) continue;
        upd(this.b1, M.b1, Vv.b1, i, d);
        for (let c = 0; c < ctx; c++) upd(this.W1, M.W1, Vv.W1, (c * V + x[c]) * H + i, d);
      }
      this.loss = loss;
      this.steps++;
      return loss;
    },

    /** Обучение: epochs проходов по тексту, с уступками браузеру между порциями. */
    async train(text, epochs, onTick) {
      if (!this.W1 || text !== this.text) this.build(text);
      const N = this.text.length - this.ctx - 1;
      if (N < 32) { onTick && onTick(0, 1, 1, 0, 'текст слишком короткий'); return { steps: 0, loss: 1, epochs: 0 }; }
      this.running = true;
      this.halted = false;
      const total = epochs * N;
      let done = 0;
      const chunk = 400;
      for (let e = 0; e < epochs && this.running; e++) {
        let sum = 0, cnt = 0;
        for (let pos = 0; pos < N; pos += chunk) {
          for (let k = pos; k < Math.min(N, pos + chunk); k++) {
            const l = this.learn(k, 0.01);
            if (l !== null) { sum += l; cnt++; }
          }
          done += Math.min(chunk, N - pos);
          if (this.loss > 0 && this.loss < this.best) this.best = this.loss;
          onTick && onTick(done, total, this.loss, this.epoch, `${this.running ? 'обучаю' : 'остановлено'} · эпоха ${e + 1}/${epochs} · ошибка ${(sum / Math.max(1, cnt)).toFixed(3)}`);
          await new Promise((r) => setTimeout(r, 0));
          if (!this.running) break;
        }
        this.epoch++;
        const mean = sum / Math.max(1, cnt);
        this.history.push(mean);
        if (this.history.length > 40) this.history.shift();
        this.loss = mean;
        if (mean < this.best) this.best = mean;
        if (!isFinite(mean)) { this.build(this.text); break; }
      }
      this.running = false;
      return { steps: this.steps, loss: this.loss, epochs: this.epoch };
    },

    stop() { this.running = false; this.halted = true; },

    peek(pos) {
      const { ctx, hidden: H, index } = this;
      const V = this.vocab.length;
      const x = new Int32Array(ctx);
      for (let c = 0; c < ctx; c++) x[c] = index[pos[c]] ?? 0;
      const h = new Float32Array(H);
      for (let i = 0; i < H; i++) h[i] = this.b1[i];
      for (let c = 0; c < ctx; c++) {
        const off = (c * V + x[c]) * H;
        for (let i = 0; i < H; i++) h[i] += this.W1[off + i];
      }
      for (let i = 0; i < H; i++) h[i] = Math.tanh(h[i]);
      const logits = new Float32Array(V);
      for (let v = 0; v < V; v++) logits[v] = this.b2[v];
      for (let i = 0; i < H; i++) {
        const hv = h[i];
        if (!hv) continue;
        const off = i * V;
        for (let v = 0; v < V; v++) logits[v] += this.W2[off + v] * hv;
      }
      return logits;
    },

    generate(seed, count = 120, temp = 0.75) {
      const { ctx, vocab: chars, index } = this;
      if (!this.W1 || !chars.length) return '';
      let out = String(seed || chars[0]);
      if (!out.length) out = chars[0];
      while (out.length < ctx) out = out[0] + out;
      for (let n = 0; n < count; n++) {
        const win = out.slice(-ctx).split('');
        const logits = this.peek(win);
        const V = chars.length;
        // top-k = 8, чтобы не было мусора, и температура
        const T = Math.max(0.15, temp);
        const idx = Array.from({ length: V }, (_, v) => v).sort((a, b) => logits[b] - logits[a]).slice(0, Math.min(8, V));
        let mx = -Infinity;
        for (const v of idx) if (logits[v] > mx) mx = logits[v];
        let sum = 0;
        const pr = idx.map((v) => { const e = Math.exp((logits[v] - mx) / T); sum += e; return e; });
        let r = Math.random() * sum;
        let chosen = idx[idx.length - 1];
        for (let i = 0; i < idx.length; i++) { r -= pr[i]; if (r <= 0) { chosen = idx[i]; break; } }
        out += chars[chosen] ?? ' ';
      }
      return out;
    },

    /** Веса в localStorage: <32 символа> не нужны — всё честно, base64 по Float32. */
    save() {
      if (!this.W1) return false;
      const b64 = (a) => {
        const u = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
        let s = '';
        for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode.apply(null, u.subarray(i, i + 8192));
        return btoa(s);
      };
      const pack = { ctx: this.ctx, hidden: this.hidden, vocab: this.vocab.join(''), epoch: this.epoch, loss: this.loss, steps: this.steps,
        W1: b64(this.W1), b1: b64(this.b1), W2: b64(this.W2), b2: b64(this.b2) };
      try { localStorage.setItem('neuro-weights', JSON.stringify(pack)); return true; } catch (e) { return false; }
    },

    load() {
      let pack;
      try { pack = JSON.parse(localStorage.getItem('neuro-weights') || 'null'); } catch (e) { pack = null; }
      if (!pack || !pack.W1) return false;
      const unb = (s) => {
        const bin = atob(s);
        const u = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
        return new Float32Array(u.buffer);
      };
      this.ctx = pack.ctx || this.ctx;
      this.hidden = pack.hidden || this.hidden;
      this.vocab = pack.vocab.split('');
      this.index = {};
      this.vocab.forEach((c, i) => { this.index[c] = i; });
      this.W1 = unb(pack.W1); this.b1 = unb(pack.b1); this.W2 = unb(pack.W2); this.b2 = unb(pack.b2);
      const V = this.vocab.length, H = this.hidden;
      this.m = { W1: new Float32Array(this.W1.length), b1: new Float32Array(H), W2: new Float32Array(this.W2.length), b2: new Float32Array(V) };
      this.v = { W1: new Float32Array(this.W1.length), b1: new Float32Array(H), W2: new Float32Array(this.W2.length), b2: new Float32Array(V) };
      this.x = new Int32Array(this.ctx);
      this.epoch = pack.epoch || 0;
      this.loss = pack.loss || 0;
      this.steps = pack.steps || 0;
      this.t = 0;
      this.text = this.text || '';
      return true;
    }
  };
