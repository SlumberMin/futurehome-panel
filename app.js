const byId = id => document.getElementById(id);
const buttons = [...document.querySelectorAll("button[data-action]")];
const readings = {
  temp: [s => s?.n2?.temp_x10, v => (v / 10).toFixed(1)],
  humidity: [s => s?.n2?.rh_x10, v => (v / 10).toFixed(1)],
  lux: [s => s?.n2?.lux],
  tvoc: [s => s?.n2?.tvoc_raw], hcho: [s => s?.n2?.hcho_raw], co2: [s => s?.n2?.co2eq_ppm],
  light: [s => s?.n1?.light, v => v === 0 ? "已关闭" : `${v}%`],
  "mix-current": [s => s?.n1?.mix, v => `当前 ${v}%`],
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
  acked: "设备已确认", applied: "网关已更新联动模式", partial: "部分设备已确认", offline: "目标离线",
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
  byId("result").className = ["acked", "applied"].includes(status) ? "good" : ["requested", "queued"].includes(status) ? "" : "bad";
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
      byId(input + "-value").textContent = value + "%";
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
  byId("water").textContent = water == null ? "漏水状态未知" : water ? "检测到漏水" : "水浸正常";
  byId("water-card").className = "water" + (water == null ? "" : water ? " wet" : " dry");
  if (data.alarm) {
    const alarm = data.alarm;
    const at = alarm.ts ? new Date(alarm.ts * 1000).toLocaleString("zh-CN", {timeZone: "Asia/Shanghai"}) : "时间未知";
    byId("last-alarm").textContent = `最近报警 #${alarm.alarm} · ${at}`;
  } else {
    byId("last-alarm").textContent = "等待事件";
  }
  byId("mode").textContent = !state?.n3 ? "自动排风状态未知" :
    state.n3.auto ? "自动排风已启用" : "手动排风模式";
  showResult(data.result);
  updateButtons();
}

function updateButtons() {
  for (const button of buttons) {
    let nodeReady = true;
    const action = button.dataset.action;
    if (["light", "mix", "rgb", "rgb-level", "rgb-effect"].includes(action)) nodeReady = state?.n1?.online;
    if (["fan", "fan-speed"].includes(action)) nodeReady = state?.n3?.online;
    if (action.startsWith("rgb")) nodeReady = nodeReady && state?.n1?.rgb != null && state?.n2?.water !== 1;
    if (action === "fan-speed") nodeReady = nodeReady && state?.n3?.fan_speed != null;
    button.disabled = !available || pending || submitting || !nodeReady;
  }
}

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
    byId(input.id + "-value").textContent = input.value + "%";
  });
}
byId("rgb").addEventListener("input", () => edited.add("rgb"));
for (const button of buttons) {
  button.addEventListener("click", async () => {
    if (submitting || pending || !available) return;
    const {range, color, action, value} = button.dataset;
    const target = range ? Number(byId(range).value) : color ? parseInt(byId(color).value.slice(1), 16) : Number(value);
    submitting = true;
    updateButtons();
    try {
      const {ok, result} = await sendControl(action, target);
      pending = ok;
      showResult(result);
      if (ok && (range || color)) edited.delete(range || color);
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
