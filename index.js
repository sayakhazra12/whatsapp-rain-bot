const { default: makeWASocket, useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion } = require("@whiskeysockets/baileys");
const QRCode = require("qrcode");
const http = require("http");
const { Boom } = require("@hapi/boom");
const https = require("https");

// Your phone number to receive rain alerts
const PHONE = "31630055742";
const AUTH_FOLDER = ".wwebjs_auth";

// Location: 2907KD, Netherlands (Capelle aan den IJssel)
const LATITUDE = 51.9225;
const LONGITUDE = 4.5722;

let isReady = false;
let qrCodeData = null;
let sock = null;

function fetchWeather() {
  return new Promise((resolve, reject) => {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${LATITUDE}&longitude=${LONGITUDE}&hourly=precipitation_probability,precipitation,weathercode&forecast_days=1&timezone=Europe%2FAmsterdam`;
    https.get(url, (res) => {
      let data = "";
      res.on("data", (chunk) => data += chunk);
      res.on("end", () => {
        try { resolve(JSON.parse(data)); }
        catch (e) { reject(e); }
      });
    }).on("error", reject);
  });
}

async function checkRain() {
  try {
    const data = await fetchWeather();
    const now = new Date(new Date().toLocaleString("en-US", { timeZone: "Europe/Amsterdam" }));
    const nextHour = now.getHours() + 1;

    const hours = data.hourly.time.map(t => new Date(t).getHours());
    const idx = hours.indexOf(nextHour);

    if (idx === -1) {
      console.log("No forecast data for next hour");
      return;
    }

    const prob = data.hourly.precipitation_probability[idx];
    const precip = data.hourly.precipitation[idx];

    console.log(`Rain check: next hour (${nextHour}:00) probability ${prob}%, expected ${precip}mm`);

    if (prob >= 50) {
      const msg = `Rain alert! There is a ${prob}% chance of rain in the next hour (${precip}mm expected). Take an umbrella!`;
      if (isReady && sock) {
        await sock.sendMessage(`${PHONE}@s.whatsapp.net`, { text: msg });
        console.log("Rain alert sent!");
      }
    } else {
      console.log(`No alert needed (${prob}% probability)`);
    }
  } catch (e) {
    console.error("Weather check failed:", e.message);
  }
}

async function startBot() {
  const { state, saveCreds } = await useMultiFileAuthState(AUTH_FOLDER);
  const { version } = await fetchLatestBaileysVersion();

  sock = makeWASocket({
    version,
    auth: state,
    printQRInTerminal: false,
    logger: require("pino")({ level: "silent" }),
  });

  sock.ev.on("creds.update", saveCreds);

  sock.ev.on("connection.update", (update) => {
    const { connection, lastDisconnect, qr } = update;

    if (qr) {
      qrCodeData = qr;
      isReady = false;
      console.log("QR code ready — visit the app URL to scan it");
    }

    if (connection === "open") {
      isReady = true;
      qrCodeData = null;
      console.log("Connected! Checking rain every hour.");
      checkRain();
      setInterval(checkRain, 60 * 60 * 1000);
    }

    if (connection === "close") {
      isReady = false;
      const shouldReconnect = lastDisconnect?.error instanceof Boom
        ? lastDisconnect.error.output?.statusCode !== DisconnectReason.loggedOut
        : true;
      if (shouldReconnect) setTimeout(startBot, 3000);
    }
  });
}

// HTTP server for QR scanning and manual test
const server = http.createServer(async (req, res) => {
  if (isReady && req.url === "/test") {
    await checkRain();
    res.writeHead(200, { "Content-Type": "text/html" });
    res.end("<h2 style='font-family:sans-serif;color:green'>Rain check done — check your WhatsApp (only sends if rain is 50% or more)</h2>");
  } else if (isReady) {
    res.writeHead(200, { "Content-Type": "text/html" });
    res.end("<h2 style='font-family:sans-serif;color:green'>WhatsApp connected! Rain bot is running.</h2><p><a href='/test'>Run rain check now</a></p>");
  } else if (qrCodeData) {
    const qrImage = await QRCode.toDataURL(qrCodeData);
    res.writeHead(200, { "Content-Type": "text/html" });
    res.end(`
      <html><body style="font-family:sans-serif;text-align:center;padding:40px">
        <h2>Scan this QR code with WhatsApp</h2>
        <p>Open WhatsApp -> three dots -> Linked Devices -> Link a Device</p>
        <img src="${qrImage}" style="width:300px;height:300px"/>
        <p style="color:gray">Refresh this page if the QR expires</p>
      </body></html>
    `);
  } else {
    res.writeHead(200, { "Content-Type": "text/html" });
    res.end("<h3 style='font-family:sans-serif'>Starting up... refresh in 15 seconds</h3>");
  }
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Server running on port ${PORT}`));

console.log("Starting WhatsApp rain bot...");
startBot();
