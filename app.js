const byId = id => document.getElementById(id);
const buttons = [...document.querySelectorAll("button[data-action]")];
const irSlot = byId("ir-slot");
const irStatus = ["红外不可用", "选择码槽后学习或发送", "正在学习，请对准接收管按遥控器",
                  "学习成功", "学习超时", "未识别到有效 NEC 信号", "保存失败"];
const mixLabels = {0: "暖光", 50: "中性", 100: "冷光"};
const rangeLabel = (id, value) => id === "mix" ? `冷光 ${value}%` : `${value}%`;
const readings = {
  temp: [s => s?.n2?.temp_x10, v => (v / 10).toFixed(1)],
  humidity: [s => s?.n2?.rh_x10, v => (v / 10).toFixed(1)],
  lux: [s => s?.n2?.lux],
  tvoc: [s => s?.n2?.tvoc_raw], hcho: [s => s?.n2?.hcho_raw], co2: [s => s?.n2?.co2eq_ppm],
  light: [s => s?.n1?.light, v => v === 0 ? "已关闭" : `${v}%`],
  "mix-current": [s => s?.n1?.mix, v => mixLabels[v] || rangeLabel("mix", v)],
  "rgb-state": [s => s?.n1?.rgb, v => v === 0 ? "已关闭" : "#" + v.toString(16).padStart(6, "0").toUpperCase()],
  "rgb-level-current": [s => s?.n1?.rgb_level, v => `当前 ${v}%`],
  "rgb-effect-current": [s => s?.n1?.rgb_effect, v => ["常亮", "呼吸", "流彩"][v] || "—"],
  fan: [s => s?.n3?.fan, v => v ? "运行中" : "已关闭"],
  speed: [s => s?.n3?.fan_speed, v => `${v}%`],
  rpm: [s => s?.n3?.rpm, v => `${v} rpm`],
  current: [s => s?.n3?.current_x10_ma, v => `${(v / 10).toFixed(1)} mA`],
  aux: [s => s?.n3?.aux, v => v ? "已开启" : "已关闭"],
};
const errors = {
  requested: "指令已发送，等待网关", queued: "已排队，等节点回执",
  acked: "设备已确认", applied: "网关已应用", dispatched: "音乐指令已发给语音模块",
  partial: "部分设备已确认", offline: "目标离线",
  busy: "设备正忙", unavailable: "当前功能不可用", invalid: "指令无效",
  no_ack: "设备未应答", failed: "执行失败", rejected: "设备拒绝执行",
  cancelled: "指令已取消", timeout: "等待回执超时",
};
let available = false;
let pending = false;
let submitting = false;
let state = null;
const edited = new Set();
const synced = {"brightness": ["n1", "light"], mix: ["n1", "mix"],
                "rgb-level": ["n1", "rgb_level"], "fan-speed": ["n3", "fan_speed"]};

function showResult(result) {
  if (!result) return;
  const status = result.status || result.error;
  const text = errors[status] || "控制失败";
  byId("result").textContent = result.total ? `${text} · ${result.confirmed}/${result.total}` :
    result.seq !== undefined ? `${text} · 序号 ${result.seq}` : text;
  byId("result").className = ["acked", "applied", "dispatched"].includes(status) ? "good" : ["requested", "queued"].includes(status) ? "" : "bad";
}

function alarmLabel(alarm) {
  const at = alarm.ts ? new Date(alarm.ts * 1000).toLocaleString("zh-CN", {timeZone: "Asia/Shanghai"}) : "时间未知";
  return `#${alarm.alarm} · ${at}`;
}

function render(data) {
  available = data.live;
  state = available ? data.state : null;
  pending = ["requested", "queued"].includes(data.result?.status);
  byId("connection").textContent = available ? "网关在线 · MQTT 已连接" : data.broker ? "等待网关在线" : "MQTT 服务未连接";
  byId("connection").className = "connection" + (available ? " live" : "");
  for (const id of ["n1", "n2", "n3"]) {
    const node = state?.[id];
    byId(id).textContent = id.toUpperCase() + " · " + (node ? node.online ? "在线" : "离线" : "未知");
    byId(id).className = "node" + (node?.online ? " on" : "");
  }
  for (const [id, [read, format = String]] of Object.entries(readings)) {
    const value = read(state);
    byId(id).textContent = value == null ? "—" : format(value);
  }
  for (const [input, [node, key]] of Object.entries(synced)) {
    const value = state?.[node]?.[key];
    if (value != null && !edited.has(input) && !pending && (input !== "brightness" || value > 0)) {
      byId(input).value = value;
      byId(input + "-value").textContent = rangeLabel(input, value);
    }
  }
  if (state?.n1?.rgb && !edited.has("rgb") && !pending) {
    byId("rgb").value = "#" + state.n1.rgb.toString(16).padStart(6, "0");
  }
  const stamp = state?.ts;
  if (stamp) {
    const date = new Date(stamp * 1000);
    byId("clock").textContent = date.toLocaleTimeString("zh-CN", {timeZone: "Asia/Shanghai", hour: "2-digit", minute: "2-digit"});
    byId("date").textContent = date.toLocaleDateString("zh-CN", {timeZone: "Asia/Shanghai", month: "long", day: "numeric", weekday: "short"});
  } else {
    byId("clock").textContent = "--:--";
    byId("date").textContent = "等待网关校时";
  }
  const water = state?.n2?.water;
  const muted = ["", " · 消音中", " · 已消音", " · 消音未确认"][state?.n2?.water_mute] || "";
  byId("water").textContent = (water == null ? "漏水状态未知" : water ? "检测到漏水" : "水浸正常") + muted;
  byId("water-card").className = "water" + (water == null ? "" : water ? " wet" : " dry");
  if (data.alarm) {
    byId("last-alarm").textContent = `最近报警 ${alarmLabel(data.alarm)}`;
  } else {
    byId("last-alarm").textContent = state && "last_alarm" in state ? "暂无报警记录" : "等待事件";
  }
  byId("mode").textContent = !state?.n3 ? "自动排风状态未知" :
    state.n3.auto ? "自动排风已启用" : "手动排风模式";
  byId("aux-mode").textContent = typeof state?.n3?.aux_auto !== "boolean" ? "自动加湿状态未知" :
    state.n3.aux_auto ? "自动加湿 · ≤40%RH 开 · ≥50%RH 关" : "手动加湿";
  const ir = state?.n3?.ir;
  for (const option of irSlot.options) {
    const slot = Number(option.value);
    const saved = ir && (ir.mask & (1 << slot)) !== 0;
    const label = `槽 ${slot + 1}${saved ? " · 已保存" : ""}`;
    if (option.textContent !== label) option.textContent = label;
  }
  const irMessage = irStatus[ir?.status];
  const irText = irMessage ? (ir.status > 1 ? `槽 ${ir.slot + 1} · ${irMessage}` : irMessage) : "红外状态未知";
  if (byId("ir-status").textContent !== irText) byId("ir-status").textContent = irText;
  showResult(data.result);
  updateButtons();
}

function updateButtons() {
  for (const button of buttons) {
    let nodeReady = true;
    const action = button.dataset.action;
    if (["light", "mix", "rgb", "rgb-level", "rgb-effect"].includes(action)) nodeReady = state?.n1?.online;
    if (action === "mix") {
      nodeReady = nodeReady && state?.n1?.mix != null && state?.n1?.alert !== 1 && state?.n2?.water !== 1;
    }
    if (["fan", "fan-speed"].includes(action)) nodeReady = state?.n3?.online;
    if (action.startsWith("rgb")) nodeReady = nodeReady && state?.n1?.rgb != null && state?.n2?.water !== 1;
    if (action === "fan-speed") nodeReady = nodeReady && state?.n3?.fan_speed != null;
    if (action === "aux" || action === "aux-auto") nodeReady = state?.n3?.online && state.n3.aux != null;
    if (action === "mute") nodeReady = state?.n2?.water === 1 && ![1, 2].includes(state.n2.water_mute);
    if (action === "music" && button.dataset.value !== "0") nodeReady = state?.n2?.water === 0;
    if (action === "ir-learn" || action === "ir-send") {
      const ir = state?.n3?.ir;
      nodeReady = state?.n3?.online && ir && ir.status !== 0 && ir.status !== 2 &&
        (action === "ir-learn" || (ir.mask & (1 << Number(irSlot.value))) !== 0);
    }
    button.disabled = !available || pending || submitting || !nodeReady;
  }
}

const historyButtons = [...document.querySelectorAll("button[data-hours]")];
let historyHours = 1;
let historyData = {step_s: 300, env: [], alarms: []};

function drawTrend(canvas, points, end, column, color) {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (!width || !height) return;
  const density = window.devicePixelRatio || 1;
  canvas.width = Math.round(width * density);
  canvas.height = Math.round(height * density);
  const ctx = canvas.getContext("2d");
  ctx.scale(density, density);
  const values = points.map(point => point[column] / 10);
  let min = Math.floor(Math.min(...values));
  let max = Math.ceil(Math.max(...values));
  if (max - min < 2) { min -= 1; max += 1; }
  const start = end - historyHours * 3600;
  const left = 37, right = width - 8, top = 12, bottom = height - 24;
  const x = stamp => left + (right - left) * (stamp - start) / (end - start);
  const y = value => bottom - (bottom - top) * (value - min) / (max - min);
  ctx.font = "12px system-ui";
  ctx.fillStyle = "#52686e";
  ctx.strokeStyle = "#cad5cf";
  for (const value of [min, max]) {
    ctx.beginPath();
    ctx.moveTo(left, y(value));
    ctx.lineTo(right, y(value));
    ctx.stroke();
    ctx.fillText(String(value), 2, y(value) + 4);
  }
  const clock = stamp => new Date(stamp * 1000).toLocaleTimeString("zh-CN",
    {timeZone: "Asia/Shanghai", hour: "2-digit", minute: "2-digit"});
  ctx.fillText(clock(start), left, height - 5);
  ctx.textAlign = "right";
  ctx.fillText(clock(end), right, height - 5);
  ctx.strokeStyle = ctx.fillStyle = color;
  ctx.lineWidth = 2;
  let prior = -Infinity;
  ctx.beginPath();
  for (const [index, point] of points.entries()) {
    if (point[0] - prior > historyData.step_s) ctx.moveTo(x(point[0]), y(values[index]));
    else ctx.lineTo(x(point[0]), y(values[index]));
    prior = point[0];
  }
  ctx.stroke();
  for (const [index, point] of points.entries()) {
    ctx.beginPath();
    ctx.arc(x(point[0]), y(values[index]), 2, 0, 2 * Math.PI);
    ctx.fill();
  }
}

function renderHistory() {
  const end = state?.ts || Math.floor(Date.now() / 1000);
  const points = historyData.env.filter(point => point[0] >= end - historyHours * 3600 && point[0] <= end);
  byId("history-status").textContent = points.length ? "每 5 分钟一笔 · 缺测时段留空" : "该时段暂无有效温湿度";
  byId("trends").hidden = points.length === 0;
  if (points.length) {
    drawTrend(byId("temperature-trend"), points, end, 1, "#ac5936");
    drawTrend(byId("humidity-trend"), points, end, 2, "#006457");
  }
  byId("alarms").replaceChildren(...(historyData.alarms.length ? historyData.alarms.map(alarm => {
    const item = document.createElement("li");
    item.textContent = `N2 · ${alarmLabel(alarm)}`;
    return item;
  }) : [Object.assign(document.createElement("li"), {textContent: "暂无记录"})]));
}

async function refreshHistory() {
  try {
    if (window.futureHomeCloud) {
      historyData = window.futureHomeCloud.history();
    } else {
      const response = await fetch("/api/history", {cache: "no-store"});
      if (response.ok) historyData = await response.json();
    }
    renderHistory();
  } catch (_) {
    byId("history-status").textContent = "历史暂未同步";
  } finally {
    setTimeout(refreshHistory, 10000);
  }
}

for (const button of historyButtons) {
  button.addEventListener("click", () => {
    historyHours = Number(button.dataset.hours);
    for (const choice of historyButtons) choice.setAttribute("aria-pressed", String(choice === button));
    renderHistory();
  });
}
window.addEventListener("resize", renderHistory);

async function refresh() {
  try {
    if (window.futureHomeCloud) {
      render(window.futureHomeCloud.snapshot());
    } else {
      const response = await fetch("/api/state", {cache: "no-store"});
      if (!response.ok) throw new Error("state");
      render(await response.json());
    }
  } catch (_) {
    render({live: false, broker: false});
  } finally {
    setTimeout(refresh, 1000);
  }
}

async function sendControl(action, value) {
  if (window.futureHomeCloud) return window.futureHomeCloud.control(action, value);
  const response = await fetch("/api/control", {
    method: "POST", headers: {"Content-Type": "application/json"},
    body: JSON.stringify({action, value}),
  });
  return {ok: response.ok, result: await response.json()};
}

for (const input of document.querySelectorAll("input[type=range]")) {
  input.addEventListener("input", () => {
    edited.add(input.id);
    byId(input.id + "-value").textContent = rangeLabel(input.id, input.value);
  });
}
byId("rgb").addEventListener("input", () => edited.add("rgb"));
irSlot.addEventListener("change", updateButtons);
for (const button of buttons) {
  button.addEventListener("click", async () => {
    if (submitting || pending || !available) return;
    const {range, color, select, action, value} = button.dataset;
    const target = color ? parseInt(byId(color).value.slice(1), 16) : Number(range || select ? byId(range || select).value : value);
    submitting = true;
    updateButtons();
    try {
      const {ok, result} = await sendControl(action, target);
      pending = ok;
      showResult(result);
      if (ok && (range || color)) edited.delete(range || color);
      if (ok && action === "mix") edited.delete("mix");
    } catch (_) {
      showResult({error: "offline"});
    } finally {
      submitting = false;
      updateButtons();
    }
  });
}
updateButtons();
refresh();
refreshHistory();
