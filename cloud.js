(() => {
  const topic = "futurehome/gw/";
  const settings = document.getElementById("cloud-settings");
  const form = document.getElementById("cloud-form");
  const hostInput = document.getElementById("cloud-host");
  const userInput = document.getElementById("cloud-user");
  const passwordInput = document.getElementById("cloud-password");
  const disconnect = document.getElementById("cloud-disconnect");
  const status = document.getElementById("cloud-status");
  const allowedHost = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+emqxsl\.cn$/i;
  const preset = new URLSearchParams(location.hash.slice(1)).get("broker");
  if (preset && allowedHost.test(preset)) hostInput.value = preset;

  let client;
  let options;
  let retry;
  let broker = false;
  let available = false;
  let lastLive = -Infinity;
  let state = null;
  let alarm = null;
  let result = null;
  let resultDue = 0;

  function isPending() {
    return result && ["requested", "queued"].includes(result.status);
  }

  function ready() {
    return broker && available && performance.now() - lastLive < 30000;
  }

  function close(text) {
    options = undefined;
    clearTimeout(retry);
    const previous = client;
    client = undefined;
    if (previous) previous.end(true);
    broker = available = false;
    lastLive = -Infinity;
    state = alarm = null;
    if (isPending()) result.status = "no_ack";
    disconnect.disabled = true;
    settings.open = true;
    status.textContent = text;
  }

  function receive(name, payload, packet) {
    const suffix = name.slice(topic.length);
    if (suffix === "availability") {
      available = payload.toString() === "online";
      if (!available) lastLive = -Infinity;
      return;
    }
    let data;
    try {
      data = JSON.parse(payload.toString());
    } catch (_) {
      return;
    }
    if (!data || typeof data !== "object") return;
    if (suffix === "state" && data.v === 1) {
      state = data;
      if (!packet.retain) lastLive = performance.now();
    } else if (suffix === "event/water" && Number.isInteger(data.alarm)) {
      alarm = data;
    } else if (result && suffix === "result/" + result.id && typeof data.status === "string") {
      result = {...result, status: data.status, seq: data.seq, confirmed: data.confirmed, total: data.total};
    }
  }

  function connect() {
    if (!options) return;
    status.textContent = "正在连接 EMQX Cloud";
    const active = mqtt.connect(`wss://${options.host}:8084/mqtt`, {
      username: options.username, password: options.password, protocolVersion: 5, clean: true,
      reconnectPeriod: 0, connectTimeout: 8000, keepalive: 20, resubscribe: false, queueQoSZero: false,
      timerVariant: "native",
    });
    client = active;
    active.on("connect", () => {
      if (client !== active) return;
      const subscriptions = ["availability", "state", "result/+", "event/water"].map(name => topic + name);
      active.subscribe(subscriptions, {qos: 1}, (error, grants) => {
        if (client !== active) return;
        if (error || grants.length !== subscriptions.length || grants.some(grant => grant.qos >= 128)) {
          close("该账号缺少控制台主题权限");
          return;
        }
        broker = true;
        status.textContent = "已连接 EMQX Cloud，可在此断开";
        settings.open = false;
      });
    });
    active.on("message", (name, payload, packet) => {
      if (client === active && name.startsWith(topic)) receive(name, payload, packet);
    });
    active.on("error", error => {
      if (client === active && [134, 135].includes(error.code)) close("MQTT 账号或密码有误");
    });
    active.on("close", () => {
      if (client !== active) return;
      client = undefined;
      active.end(true);
      broker = available = false;
      lastLive = -Infinity;
      if (isPending()) result.status = "no_ack";
      status.textContent = "连接中断，正在重连";
      retry = setTimeout(connect, 3000);
    });
  }

  form.addEventListener("submit", event => {
    event.preventDefault();
    const host = hostInput.value.trim().toLowerCase();
    if (!allowedHost.test(host)) {
      status.textContent = "请输入 EMQX Cloud 中国站的 emqxsl.cn 部署地址";
      return;
    }
    const username = userInput.value.trim();
    const password = passwordInput.value;
    passwordInput.value = "";
    close("");
    state = alarm = result = null;
    options = {host, username, password};
    disconnect.disabled = false;
    connect();
  });
  disconnect.addEventListener("click", () => close("已断开，输入密码可重新连接"));
  window.addEventListener("pagehide", () => close("已断开，输入密码可重新连接"));

  window.futureHomeCloud = {
    snapshot() {
      if (isPending() && performance.now() >= resultDue) result.status = "timeout";
      const live = ready();
      return {broker, live, state: live ? state : null, alarm, result};
    },
    control(action, value) {
      if (!ready() || !client?.connected) return {ok: false, result: {error: "offline"}};
      if (isPending()) return {ok: false, result: {error: "busy"}};
      const id = (crypto.getRandomValues(new Uint32Array(1))[0] || 1).toString(16).padStart(8, "0");
      result = {id, status: "requested"};
      resultDue = performance.now() + 50000;
      client.publish(topic + `set/${id}/${action}`, String(value),
        {qos: 1, retain: false, properties: {messageExpiryInterval: 5}},
        (error, packet) => {
          if (result?.id === id && isPending() && (error || packet?.reasonCode >= 128)) {
            result.status = "rejected";
          }
        });
      return {ok: true, result};
    },
  };
})();
