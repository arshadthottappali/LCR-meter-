/* ==========================================================================
   LCR Sweep — Interactive Impedance Simulator, Hardware Selector & UI Logic
   Mirrors the exact equations in lcr_app/core/params.py (42 Hz – 5 MHz)
   ========================================================================== */

(function () {
  "use strict";

  const EPS0 = 8.8541878128e-12;
  const C0_DEFAULT = 1.0e-11; // 10 pF geometric capacitance (A = 1.13 mm², d = 1 µm)

  // SI Formatter matching lcr_app/core/params.py -> si_format()
  function siFormat(value, unit, digits = 4) {
    if (value === null || value === undefined || !Number.isFinite(value)) {
      return "—";
    }
    if (value === 0) {
      return unit ? "0 " + unit : "0";
    }
    if (!unit) {
      const absV = Math.abs(value);
      if (absV >= 0.001 && absV < 10000) {
        return Number(value.toPrecision(digits)).toString();
      }
      return value.toExponential(digits - 1);
    }
    const prefixes = {
      "-15": "f",
      "-12": "p",
      "-9": "n",
      "-6": "µ",
      "-3": "m",
      "0": "",
      "3": "k",
      "6": "M",
      "9": "G",
      "12": "T"
    };
    let exp = Math.floor(Math.log10(Math.abs(value)) / 3) * 3;
    exp = Math.max(-15, Math.min(12, exp));
    const scaled = value / Math.pow(10, exp);
    const numStr = Number(scaled.toPrecision(digits)).toString();
    return (numStr + " " + (prefixes[String(exp)] || "") + unit).trim();
  }

  // Exact parameter derivation from (|Z|, theta_deg, freq_hz)
  function deriveParameters(zRe, zIm, freqHz) {
    const zAbs = Math.hypot(zRe, zIm);
    const thetaRad = Math.atan2(zIm, zRe);
    const thetaDeg = (thetaRad * 180) / Math.PI;
    const w = 2 * Math.PI * freqHz;

    const rs = zRe;
    const x = zIm;
    const yAbs = zAbs > 0 ? 1 / zAbs : NaN;
    const denomZ2 = zRe * zRe + zIm * zIm;
    const g = denomZ2 > 0 ? zRe / denomZ2 : NaN;
    const b = denomZ2 > 0 ? -zIm / denomZ2 : NaN;

    const ls = x / w;
    const cs = x !== 0 ? -1 / (w * x) : NaN;
    const rp = g !== 0 ? 1 / g : NaN;
    const lp = b !== 0 ? -1 / (w * b) : NaN;
    const cp = b / w;
    const d = x !== 0 ? Math.abs(rs / x) : NaN;
    const q = rs !== 0 ? Math.abs(x / rs) : NaN;

    const epsPrime = cp / C0_DEFAULT;
    const epsDoublePrime = g / (w * C0_DEFAULT);

    return {
      freq: freqHz,
      Z: zAbs,
      theta: thetaDeg,
      Rs: rs,
      X: x,
      NegX: -x,
      Ls: ls,
      Cs: cs,
      Rp: rp,
      Lp: lp,
      Cp: cp,
      Y: yAbs,
      G: g,
      B: b,
      D: d,
      Q: q,
      eps1: epsPrime,
      eps2: epsDoublePrime
    };
  }

  // Complex arithmetic helpers
  function cAdd(a, b) {
    return [a[0] + b[0], a[1] + b[1]];
  }
  function cDiv(a, b) {
    const d = b[0] * b[0] + b[1] * b[1];
    return [(a[0] * b[0] + a[1] * b[1]) / d, (a[1] * b[0] - a[0] * b[1]) / d];
  }
  function cInv(a) {
    return cDiv([1, 0], a);
  }
  // (1 + (j w tau)^a) for Cole-Cole relaxation
  function coleColeDenom(wTau, a) {
    // j^a = cos(a*pi/2) + j*sin(a*pi/2)
    const mag = Math.pow(wTau, a);
    const ang = (a * Math.PI) / 2;
    return [1 + mag * Math.cos(ang), mag * Math.sin(ang)];
  }

  // Physical DUT Models across 42 Hz – 5 MHz
  const DUT_MODELS = {
    cole_cole: {
      label: "Thin-Film Polymer Dielectric (Cole–Cole + ITO)",
      paramLabel: "Relaxation Peak f₀",
      min: 2.7, // 10^2.7 ≈ 500 Hz
      max: 5.5, // 10^5.5 ≈ 316 kHz
      step: 0.05,
      defaultVal: 4.2, // ~15.8 kHz
      defaultY1: "eps1",
      defaultY2: "eps2",
      formatParam: (v) => siFormat(Math.pow(10, v), "Hz", 3),
      impedance: (f, sliderVal) => {
        const w = 2 * Math.PI * f;
        const fPeak = Math.pow(10, sliderVal);
        const tau = 1 / (2 * Math.PI * fPeak);
        const epsInf = 4.5;
        const deltaEps = 72.0;
        const alpha = 0.88;
        const sigmaDc = 1.4e-7; // S/m

        const denom = coleColeDenom(w * tau, alpha);
        const frac = cDiv([deltaEps, 0], denom);
        const epsRe = epsInf + frac[0];
        // frac[1] is negative; eps'' = -frac[1] + sigma_dc / (eps0 * w)
        const epsImLoss = -frac[1] + sigmaDc / (EPS0 * w);

        // Y_film = j * w * C0 * (eps' - j*eps'') = w * C0 * eps'' + j * w * C0 * eps'
        const yFilm = [w * C0_DEFAULT * epsImLoss, w * C0_DEFAULT * epsRe];
        const zFilm = cInv(yFilm);
        const rIto = 35.0; // 35 ohm ITO electrode series resistance
        return cAdd(zFilm, [rIto, 0]);
      }
    },
    mlcc: {
      label: "1 µF MLCC Capacitor (ESR & Self-Resonance)",
      paramLabel: "Series ESR",
      min: -1.5, // ~31 mΩ
      max: 0.7, // ~5 Ω
      step: 0.05,
      defaultVal: -0.75, // ~178 mΩ
      defaultY1: "Z",
      defaultY2: "theta",
      formatParam: (v) => siFormat(Math.pow(10, v), "Ω", 3),
      impedance: (f, sliderVal) => {
        const w = 2 * Math.PI * f;
        const c = 1.0e-6; // 1 µF
        const esl = 5.6e-9; // 5.6 nH -> f_SRF ≈ 2.13 MHz inside 42 Hz–5 MHz!
        const esr = Math.pow(10, sliderVal);
        return [esr, w * esl - 1 / (w * c)];
      }
    },
    rc_semicircle: {
      label: "Bulk Ceramic Pellet / Ionic Cell (Nyquist Semicircle)",
      paramLabel: "Bulk Resistance R_b",
      min: 3.0, // 1 kΩ
      max: 5.3, // 200 kΩ
      step: 0.05,
      defaultVal: 4.3, // ~20 kΩ
      defaultY1: "Z",
      defaultY2: "Cp",
      formatParam: (v) => siFormat(Math.pow(10, v), "Ω", 3),
      impedance: (f, sliderVal) => {
        const w = 2 * Math.PI * f;
        const rContact = 120.0;
        const rBulk = Math.pow(10, sliderVal);
        const cBulk = 4.7e-10; // 470 pF
        // Parallel R_b || C_b in series with R_contact
        const yPar = [1 / rBulk, w * cBulk];
        return cAdd([rContact, 0], cInv(yPar));
      }
    },
    inductor: {
      label: "47 µH Power Inductor (Winding R + Stray Cp)",
      paramLabel: "DC Winding Resistance",
      min: -0.5, // 0.32 Ω
      max: 1.5, // 31.6 Ω
      step: 0.05,
      defaultVal: 0.35, // ~2.24 Ω
      defaultY1: "Z",
      defaultY2: "Q",
      formatParam: (v) => siFormat(Math.pow(10, v), "Ω", 3),
      impedance: (f, sliderVal) => {
        const w = 2 * Math.PI * f;
        const l = 47e-6;
        const rDc = Math.pow(10, sliderVal) + 0.0008 * Math.sqrt(f);
        const cpStray = 26e-12; // 26 pF -> resonates ~4.55 MHz inside sweep!
        const zRl = [rDc, w * l];
        const yTotal = cAdd(cInv(zRl), [0, w * cpStray]);
        return cInv(yTotal);
      }
    }
  };

  const AXIS_META = {
    Z: { label: "|Z|", unit: "Ω", log: true },
    theta: { label: "θ", unit: "°", log: false },
    Cp: { label: "Cp", unit: "F", log: true },
    Cs: { label: "Cs", unit: "F", log: true },
    Rs: { label: "Rs", unit: "Ω", log: true },
    D: { label: "D (tan δ)", unit: "", log: true },
    Q: { label: "Q", unit: "", log: true },
    eps1: { label: "ε′ (real permittivity)", unit: "", log: true },
    eps2: { label: "ε″ (dielectric loss)", unit: "", log: true }
  };

  // Generate 81 logarithmic points from 42 Hz to 5 MHz (exact Hioki 3532-50 span)
  const N_POINTS = 81;
  const F_MIN = 42;
  const F_MAX = 5000000;
  const FREQS = Array.from({ length: N_POINTS }, (_, i) => {
    const t = i / (N_POINTS - 1);
    return F_MIN * Math.pow(F_MAX / F_MIN, t);
  });

  // Theme handling
  const themeBtn = document.getElementById("theme-toggle-btn");
  const rootEl = document.documentElement;

  function applyTheme(theme) {
    if (theme === "dark") {
      rootEl.setAttribute("data-theme", "dark");
    } else {
      rootEl.removeAttribute("data-theme");
    }
    if (themeBtn) {
      themeBtn.setAttribute(
        "aria-label",
        theme === "dark" ? "Switch to light laboratory theme" : "Switch to dark instrument theme"
      );
      themeBtn.title = theme === "dark" ? "Light theme" : "Dark theme";
    }
    renderSimulator();
  }

  const savedTheme = localStorage.getItem("lcr_sweep_theme");
  if (savedTheme === "dark" || savedTheme === "light") {
    applyTheme(savedTheme);
  }

  if (themeBtn) {
    themeBtn.addEventListener("click", () => {
      const next = rootEl.getAttribute("data-theme") === "dark" ? "light" : "dark";
      localStorage.setItem("lcr_sweep_theme", next);
      applyTheme(next);
    });
  }

  // Product Showcase Tabs
  const showcaseTabs = document.querySelectorAll(".showcase-tab");
  const showcaseStages = document.querySelectorAll(".showcase-stage");
  showcaseTabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      const targetId = tab.getAttribute("aria-controls");
      showcaseTabs.forEach((t) => t.setAttribute("aria-selected", String(t === tab)));
      showcaseStages.forEach((stage) => {
        stage.hidden = stage.id !== targetId;
      });
    });
  });

  // Hardware Adapter Selector Tabs
  const adapterBtns = document.querySelectorAll(".adapter-btn");
  const adapterDetails = document.querySelectorAll(".adapter-detail");
  adapterBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      const targetId = btn.getAttribute("aria-controls");
      adapterBtns.forEach((b) => b.setAttribute("aria-selected", String(b === btn)));
      adapterDetails.forEach((panel) => {
        panel.hidden = panel.id !== targetId;
      });
    });
  });

  // Copy-to-clipboard buttons
  document.querySelectorAll("[data-copy-text], [data-copy-target]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      let text = btn.getAttribute("data-copy-text");
      const targetSel = btn.getAttribute("data-copy-target");
      if (!text && targetSel) {
        const el = document.querySelector(targetSel);
        if (el) text = el.textContent;
      }
      if (!text) return;
      const original = btn.textContent;
      try {
        await navigator.clipboard.writeText(text.trim());
        btn.textContent = "Copied ✓";
      } catch (_err) {
        btn.textContent = "Select & Copy";
      }
      setTimeout(() => {
        btn.textContent = original;
      }, 1800);
    });
  });

  // =========================================================================
  // Interactive Simulator Canvas Engine
  // =========================================================================
  const dutSelect = document.getElementById("sim-dut-select");
  const y1Select = document.getElementById("sim-y1-select");
  const y2Select = document.getElementById("sim-y2-select");
  const paramSlider = document.getElementById("sim-param-slider");
  const paramNameEl = document.getElementById("sim-param-name");
  const paramValEl = document.getElementById("sim-param-val");
  const bodeCanvas = document.getElementById("sim-bode-canvas");
  const nyquistCanvas = document.getElementById("sim-nyquist-canvas");
  const legY1 = document.getElementById("sim-legend-y1");
  const legY2 = document.getElementById("sim-legend-y2");

  let sweepPoints = [];
  let activeIndex = 36; // Default cursor ~18 kHz

  function cssVar(name) {
    return getComputedStyle(rootEl).getPropertyValue(name).trim();
  }

  function syncModelControls() {
    if (!dutSelect || !paramSlider) return;
    const model = DUT_MODELS[dutSelect.value] || DUT_MODELS.cole_cole;
    paramSlider.min = String(model.min);
    paramSlider.max = String(model.max);
    paramSlider.step = String(model.step);
    paramSlider.value = String(model.defaultVal);
    if (y1Select) y1Select.value = model.defaultY1;
    if (y2Select) y2Select.value = model.defaultY2;
    if (paramNameEl) paramNameEl.textContent = model.paramLabel;
    if (paramValEl) paramValEl.textContent = model.formatParam(Number(paramSlider.value));
  }

  function computeSweep() {
    if (!dutSelect || !paramSlider) return;
    const model = DUT_MODELS[dutSelect.value] || DUT_MODELS.cole_cole;
    const sVal = Number(paramSlider.value);
    if (paramValEl) paramValEl.textContent = model.formatParam(sVal);
    sweepPoints = FREQS.map((f) => {
      const [zRe, zIm] = model.impedance(f, sVal);
      return deriveParameters(zRe, zIm, f);
    });
  }

  function setupHiDPICanvas(canvas) {
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(260, Math.floor(rect.width));
    const h = Math.max(200, Math.floor(rect.height));
    if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
    }
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, w, h };
  }

  function getSeriesBounds(key) {
    const meta = AXIS_META[key] || AXIS_META.Z;
    const useLog = meta.log;
    const vals = [];
    for (const pt of sweepPoints) {
      let v = pt[key];
      if (!Number.isFinite(v)) continue;
      if (useLog) {
        v = Math.abs(v);
        if (v > 1e-18) vals.push(Math.log10(v));
      } else {
        vals.push(v);
      }
    }
    if (!vals.length) return { min: 0, max: 1, useLog };
    let min = Math.min(...vals);
    let max = Math.max(...vals);
    if (Math.abs(max - min) < 1e-6) {
      min -= 0.5;
      max += 0.5;
    } else {
      const pad = (max - min) * 0.08;
      min -= pad;
      max += pad;
    }
    return { min, max, useLog };
  }

  function drawBode() {
    if (!bodeCanvas || !sweepPoints.length) return;
    const { ctx, w, h } = setupHiDPICanvas(bodeCanvas);
    const padL = 56;
    const padR = 56;
    const padT = 16;
    const padB = 34;
    const pw = w - padL - padR;
    const ph = h - padT - padB;

    const k1 = y1Select ? y1Select.value : "Z";
    const k2 = y2Select ? y2Select.value : "theta";
    const m1 = AXIS_META[k1] || AXIS_META.Z;
    const m2 = AXIS_META[k2] || AXIS_META.theta;
    if (legY1) legY1.textContent = m1.label;
    if (legY2) legY2.textContent = m2.label;

    const bg = cssVar("--plot-bg");
    const gridCol = cssVar("--plot-grid");
    const gridMajor = cssVar("--plot-grid-major");
    const axisCol = cssVar("--plot-axis");
    const col1 = cssVar("--plot-trace-1");
    const col2 = cssVar("--plot-trace-2");
    const curCol = cssVar("--plot-cursor");

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    const logFMin = Math.log10(F_MIN);
    const logFMax = Math.log10(F_MAX);
    const xOfF = (f) => padL + ((Math.log10(f) - logFMin) / (logFMax - logFMin)) * pw;

    // Decade grid lines (100 Hz, 1 kHz, 10 kHz, 100 kHz, 1 MHz)
    ctx.font = '11px "JetBrains Mono", monospace';
    ctx.textAlign = "center";
    const decades = [
      { f: 100, lbl: "100 Hz" },
      { f: 1e3, lbl: "1 kHz" },
      { f: 1e4, lbl: "10 kHz" },
      { f: 1e5, lbl: "100 kHz" },
      { f: 1e6, lbl: "1 MHz" },
      { f: 5e6, lbl: "5 MHz" }
    ];
    for (let d = 1; d <= 6; d++) {
      for (let m = 2; m <= 9; m++) {
        const fSub = m * Math.pow(10, d);
        if (fSub < F_MIN || fSub > F_MAX) continue;
        const x = xOfF(fSub);
        ctx.strokeStyle = gridCol;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x, padT);
        ctx.lineTo(x, padT + ph);
        ctx.stroke();
      }
    }
    decades.forEach(({ f, lbl }) => {
      const x = xOfF(f);
      ctx.strokeStyle = gridMajor;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, padT);
      ctx.lineTo(x, padT + ph);
      ctx.stroke();
      ctx.fillStyle = axisCol;
      ctx.fillText(lbl, x, padT + ph + 18);
    });

    // Horizontal grid lines (4 divisions)
    const b1 = getSeriesBounds(k1);
    const b2 = getSeriesBounds(k2);
    for (let i = 0; i <= 4; i++) {
      const y = padT + (i / 4) * ph;
      ctx.strokeStyle = i === 0 || i === 4 ? gridMajor : gridCol;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(padL + pw, y);
      ctx.stroke();

      const raw1 = b1.max - (i / 4) * (b1.max - b1.min);
      const val1 = b1.useLog ? Math.pow(10, raw1) : raw1;
      ctx.fillStyle = col1;
      ctx.textAlign = "right";
      ctx.fillText(siFormat(val1, m1.unit, 2), padL - 6, y + 4);

      const raw2 = b2.max - (i / 4) * (b2.max - b2.min);
      const val2 = b2.useLog ? Math.pow(10, raw2) : raw2;
      ctx.fillStyle = col2;
      ctx.textAlign = "left";
      ctx.fillText(siFormat(val2, m2.unit, 2), padL + pw + 6, y + 4);
    }

    const yOf = (pt, key, bounds) => {
      let v = pt[key];
      if (!Number.isFinite(v)) return null;
      if (bounds.useLog) {
        v = Math.abs(v);
        if (v <= 1e-18) return null;
        v = Math.log10(v);
      }
      return padT + ((bounds.max - v) / (bounds.max - bounds.min)) * ph;
    };

    // Plot Trace 1 (Cobalt)
    ctx.strokeStyle = col1;
    ctx.lineWidth = 2.25;
    ctx.beginPath();
    let started = false;
    sweepPoints.forEach((pt) => {
      const x = xOfF(pt.freq);
      const y = yOf(pt, k1, b1);
      if (y === null) return;
      if (!started) {
        ctx.moveTo(x, y);
        started = true;
      } else {
        ctx.lineTo(x, y);
      }
    });
    ctx.stroke();

    // Plot Trace 2 (Copper)
    ctx.strokeStyle = col2;
    ctx.lineWidth = 2.0;
    ctx.setLineDash([5, 3]);
    ctx.beginPath();
    started = false;
    sweepPoints.forEach((pt) => {
      const x = xOfF(pt.freq);
      const y = yOf(pt, k2, b2);
      if (y === null) return;
      if (!started) {
        ctx.moveTo(x, y);
        started = true;
      } else {
        ctx.lineTo(x, y);
      }
    });
    ctx.stroke();
    ctx.setLineDash([]);

    // Active Frequency Cursor
    const act = sweepPoints[activeIndex];
    if (act) {
      const cx = xOfF(act.freq);
      ctx.strokeStyle = curCol;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(cx, padT);
      ctx.lineTo(cx, padT + ph);
      ctx.stroke();

      const cy1 = yOf(act, k1, b1);
      if (cy1 !== null) {
        ctx.fillStyle = col1;
        ctx.beginPath();
        ctx.arc(cx, cy1, 4.5, 0, 2 * Math.PI);
        ctx.fill();
      }
      const cy2 = yOf(act, k2, b2);
      if (cy2 !== null) {
        ctx.fillStyle = col2;
        ctx.beginPath();
        ctx.arc(cx, cy2, 4.5, 0, 2 * Math.PI);
        ctx.fill();
      }
    }

    // Plot border
    ctx.strokeStyle = gridMajor;
    ctx.lineWidth = 1;
    ctx.strokeRect(padL, padT, pw, ph);
  }

  function drawNyquist() {
    if (!nyquistCanvas || !sweepPoints.length) return;
    const { ctx, w, h } = setupHiDPICanvas(nyquistCanvas);
    const padL = 58;
    const padR = 30;
    const padT = 16;
    const padB = 34;
    const pw = w - padL - padR;
    const ph = h - padT - padB;

    const bg = cssVar("--plot-bg");
    const gridCol = cssVar("--plot-grid");
    const gridMajor = cssVar("--plot-grid-major");
    const axisCol = cssVar("--plot-axis");
    const col1 = cssVar("--plot-trace-1");
    const curCol = cssVar("--plot-cursor");

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    const xs = sweepPoints.map((p) => p.Rs).filter(Number.isFinite);
    const ys = sweepPoints.map((p) => p.NegX).filter(Number.isFinite);
    let xMin = Math.min(0, ...xs);
    let xMax = Math.max(...xs);
    let yMin = Math.min(0, ...ys);
    let yMax = Math.max(...ys);

    const span = Math.max(xMax - xMin, yMax - yMin, 1e-3) * 1.1;
    xMax = xMin + span;
    yMax = yMin + span;

    const mapX = (v) => padL + ((v - xMin) / (xMax - xMin)) * pw;
    const mapY = (v) => padT + ((yMax - v) / (yMax - yMin)) * ph;

    ctx.font = '11px "JetBrains Mono", monospace';
    for (let i = 0; i <= 4; i++) {
      const gx = padL + (i / 4) * pw;
      const gy = padT + (i / 4) * ph;
      ctx.strokeStyle = gridCol;
      ctx.beginPath();
      ctx.moveTo(gx, padT);
      ctx.lineTo(gx, padT + ph);
      ctx.moveTo(padL, gy);
      ctx.lineTo(padL + pw, gy);
      ctx.stroke();

      if (i % 2 === 0) {
        const vx = xMin + (i / 4) * (xMax - xMin);
        ctx.fillStyle = axisCol;
        ctx.textAlign = "center";
        ctx.fillText(siFormat(vx, "Ω", 2), gx, padT + ph + 18);
      }
      const vy = yMax - (i / 4) * (yMax - yMin);
      ctx.fillStyle = axisCol;
      ctx.textAlign = "right";
      ctx.fillText(siFormat(vy, "Ω", 2), padL - 6, gy + 4);
    }

    // Locus curve
    ctx.strokeStyle = col1;
    ctx.lineWidth = 2.25;
    ctx.beginPath();
    sweepPoints.forEach((p, idx) => {
      const px = mapX(p.Rs);
      const py = mapY(p.NegX);
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.stroke();

    // Active cursor marker on Nyquist
    const act = sweepPoints[activeIndex];
    if (act) {
      const cx = mapX(act.Rs);
      const cy = mapY(act.NegX);
      ctx.fillStyle = curCol;
      ctx.beginPath();
      ctx.arc(cx, cy, 5.5, 0, 2 * Math.PI);
      ctx.fill();
      ctx.strokeStyle = bg;
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    ctx.strokeStyle = gridMajor;
    ctx.lineWidth = 1;
    ctx.strokeRect(padL, padT, pw, ph);
  }

  function updateReadoutBar() {
    const act = sweepPoints[activeIndex];
    if (!act) return;
    const set = (id, txt) => {
      const el = document.getElementById(id);
      if (el) el.textContent = txt;
    };
    set("ro-freq", siFormat(act.freq, "Hz", 4));
    set("ro-z", siFormat(act.Z, "Ω", 4));
    set("ro-theta", act.theta.toFixed(2) + "°");
    set("ro-rs", siFormat(act.Rs, "Ω", 4));
    set("ro-x", siFormat(act.X, "Ω", 4));
    set("ro-cp", siFormat(act.Cp, "F", 4));
    set("ro-cs", siFormat(act.Cs, "F", 4));
    set("ro-ls", siFormat(act.Ls, "H", 4));
    set("ro-rp", siFormat(act.Rp, "Ω", 4));
    set("ro-y", siFormat(act.Y, "S", 4));
    set("ro-d", siFormat(act.D, "", 4));
    set("ro-q", siFormat(act.Q, "", 4));
    set("ro-eps1", siFormat(act.eps1, "", 4));
    set("ro-eps2", siFormat(act.eps2, "", 4));
  }

  function renderSimulator() {
    if (!bodeCanvas) return;
    computeSweep();
    drawBode();
    drawNyquist();
    updateReadoutBar();
  }

  function pickFrequencyFromPointer(evt) {
    const rect = bodeCanvas.getBoundingClientRect();
    const padL = 56;
    const padR = 56;
    const pw = Math.max(40, rect.width - padL - padR);
    const relX = Math.max(0, Math.min(1, (evt.clientX - rect.left - padL) / pw));
    const idx = Math.round(relX * (N_POINTS - 1));
    if (idx !== activeIndex) {
      activeIndex = idx;
      drawBode();
      drawNyquist();
      updateReadoutBar();
    }
  }

  if (bodeCanvas) {
    let isDragging = false;
    bodeCanvas.addEventListener("pointerdown", (e) => {
      isDragging = true;
      pickFrequencyFromPointer(e);
    });
    window.addEventListener("pointerup", () => {
      isDragging = false;
    });
    bodeCanvas.addEventListener("pointermove", (e) => {
      if (isDragging || e.pointerType === "mouse") {
        pickFrequencyFromPointer(e);
      }
    });
  }

  if (dutSelect) {
    dutSelect.addEventListener("change", () => {
      syncModelControls();
      renderSimulator();
    });
  }
  if (y1Select) y1Select.addEventListener("change", renderSimulator);
  if (y2Select) y2Select.addEventListener("change", renderSimulator);
  if (paramSlider) paramSlider.addEventListener("input", renderSimulator);
  window.addEventListener("resize", renderSimulator);

  syncModelControls();
  renderSimulator();
})();
