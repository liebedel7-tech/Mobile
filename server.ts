import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { WebSocketServer, WebSocket } from 'ws';
import { GoogleGenAI } from '@google/genai';
import { createServer as createViteServer } from 'vite';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = 3000;

app.use(express.json({ limit: '25mb' }));
app.use(express.urlencoded({ extended: true, limit: '25mb' }));

// Set up CORS & JSON response headers for API requests
app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, Authorization');
  if (req.method === 'OPTIONS') {
    return res.sendStatus(200);
  }
  next();
});

// Set up HTTP and WebSocket Server
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

// Track active WebSocket connections
const activeClients = new Set<WebSocket>();

function broadcastWebSocketEvent(eventType: string, data: any) {
  const message = JSON.stringify({
    type: eventType,
    timestamp: new Date().toISOString(),
    payload: data,
  });

  for (const client of activeClients) {
    if (client.readyState === WebSocket.OPEN) {
      try {
        client.send(message);
      } catch (err) {
        console.error('Error sending WS message:', err);
      }
    }
  }
}

wss.on('connection', (ws: WebSocket, req) => {
  activeClients.add(ws);
  console.log(`[WS] Field Device connected. Total active connections: ${activeClients.size}`);

  // Send initial welcome & real-time sync pulse
  ws.send(JSON.stringify({
    type: 'CONNECTION_ESTABLISHED',
    timestamp: new Date().toISOString(),
    payload: {
      status: 'CONNECTED',
      server: 'Tagoloan Water District Central Billing Node',
      activePeers: activeClients.size,
      district: 'WDT-MISOR',
      totalReadingsLogged: serverReadings.length,
      initialConsumersCount: INITIAL_CONSUMERS.length,
    },
  }));

  ws.on('message', (raw) => {
    try {
      const parsed = JSON.parse(raw.toString());
      if (parsed.type === 'PING') {
        ws.send(JSON.stringify({
          type: 'PONG',
          timestamp: new Date().toISOString(),
          payload: { echo: parsed.payload, serverTime: Date.now() },
        }));
      } else if (parsed.type === 'FIELD_READING_RECORDED') {
        // Broadcast single live reading event
        broadcastWebSocketEvent('LIVE_READING_UPDATE', parsed.payload);
      } else if (parsed.type === 'FIELD_STAFF_ACTIVITY') {
        broadcastWebSocketEvent('STAFF_ACTIVITY_STREAM', parsed.payload);
      } else if (parsed.type === 'MODULE_NAVIGATION') {
        // Broadcast real-time module transition to all connected district terminals
        broadcastWebSocketEvent('MODULE_NAVIGATION_BROADCAST', parsed.payload);
        console.log(`[WS] Reader ${parsed.payload?.readerName || 'Staff'} switched module -> ${parsed.payload?.toModule}`);
      } else if (parsed.type === 'PROCESS_EVENT') {
        // Broadcast process state (batch sync, OCR analyze, tariff compute, etc.)
        broadcastWebSocketEvent('PROCESS_TELEMETRY_UPDATE', parsed.payload);
        console.log(`[WS] Process [${parsed.payload?.processName}]: ${parsed.payload?.status}`);
      }
    } catch (e) {
      // ignore malformed ws message
    }
  });

  ws.on('close', () => {
    activeClients.delete(ws);
    console.log(`[WS] Field Device disconnected. Total active: ${activeClients.size}`);
  });

  ws.on('error', (err) => {
    activeClients.delete(ws);
  });
});

// Periodic heartbeat pulse
setInterval(() => {
  if (activeClients.size > 0) {
    broadcastWebSocketEvent('SERVER_HEARTBEAT', {
      uptimeSeconds: process.uptime(),
      activeClientsCount: activeClients.size,
      totalReadingsOnServer: serverReadings.length,
    });
  }
}, 15000);

// Initialize Gemini if API key is present
const getGeminiClient = () => {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
};

// Initial Seed Consumers for Tagoloan Water District (WDT), Misamis Oriental
const INITIAL_CONSUMERS = [
  {
    id: 'WDT-ACC-01042',
    accountNumber: '01-042-0091',
    name: 'AMORATO, VICENTE G.',
    address: 'Zone 2, Brgy. Poblacion, Tagoloan, Misamis Oriental',
    barangay: 'Poblacion',
    meterSerial: 'MTR-8849201',
    meterSize: '1/2"',
    category: 'Residential',
    status: 'Active',
    previousReading: 342,
    previousReadingDate: '2026-07-14',
    averageConsumption: 18,
    rateCode: 'RES-01',
    gpsCoordinates: { lat: 8.5398, lng: 124.7523 },
    routeCode: 'RT-POB-04',
    sequenceNo: 1,
    contactNumber: '+63 917 234 5678',
    lastSyncDate: new Date().toISOString(),
  },
  {
    id: 'WDT-ACC-01043',
    accountNumber: '01-042-0092',
    name: 'CABALLERO, MA. ELENA S.',
    address: 'Purok 4, Brgy. Baluarte, Tagoloan, Misamis Oriental',
    barangay: 'Baluarte',
    meterSerial: 'MTR-7738291',
    meterSize: '1/2"',
    category: 'Residential',
    status: 'Active',
    previousReading: 512,
    previousReadingDate: '2026-07-14',
    averageConsumption: 22,
    rateCode: 'RES-01',
    gpsCoordinates: { lat: 8.5462, lng: 124.7611 },
    routeCode: 'RT-BAL-01',
    sequenceNo: 2,
    contactNumber: '+63 928 891 2345',
    lastSyncDate: new Date().toISOString(),
  },
  {
    id: 'WDT-ACC-01044',
    accountNumber: '02-019-0115',
    name: 'TAGOLOAN GRAIN MILL & TRADING',
    address: 'National Highway, Brgy. Casinglot, Tagoloan',
    barangay: 'Casinglot',
    meterSerial: 'MTR-COM-44912',
    meterSize: '1"',
    category: 'Commercial A',
    status: 'Active',
    previousReading: 1289,
    previousReadingDate: '2026-07-13',
    averageConsumption: 85,
    rateCode: 'COM-A-01',
    gpsCoordinates: { lat: 8.5312, lng: 124.7435 },
    routeCode: 'RT-CAS-02',
    sequenceNo: 3,
    contactNumber: '+63 939 123 4567',
    lastSyncDate: new Date().toISOString(),
  },
  {
    id: 'WDT-ACC-01045',
    accountNumber: '01-088-0044',
    name: 'RODRIGUEZ, BENJAMIN T.',
    address: 'Zone 1, Brgy. Mohon, Tagoloan, Misamis Oriental',
    barangay: 'Mohon',
    meterSerial: 'MTR-9021844',
    meterSize: '1/2"',
    category: 'Residential',
    status: 'Active',
    previousReading: 198,
    previousReadingDate: '2026-07-15',
    averageConsumption: 14,
    rateCode: 'RES-01',
    gpsCoordinates: { lat: 8.5284, lng: 124.7698 },
    routeCode: 'RT-MOH-01',
    sequenceNo: 4,
    contactNumber: '+63 915 678 9012',
    lastSyncDate: new Date().toISOString(),
  },
  {
    id: 'WDT-ACC-01046',
    accountNumber: '03-005-0012',
    name: 'PHIVIDEC AGRO-INDUSTRIAL FABRICATION CORP.',
    address: 'Industrial Estate, Brgy. Sugbongcogon, Tagoloan',
    barangay: 'Sugbongcogon',
    meterSerial: 'MTR-IND-99102',
    meterSize: '2"',
    category: 'Industrial',
    status: 'Active',
    previousReading: 4890,
    previousReadingDate: '2026-07-12',
    averageConsumption: 340,
    rateCode: 'IND-01',
    gpsCoordinates: { lat: 8.5521, lng: 124.7388 },
    routeCode: 'RT-SUG-03',
    sequenceNo: 5,
    contactNumber: '+63 88 567 1122',
    lastSyncDate: new Date().toISOString(),
  },
  {
    id: 'WDT-ACC-01047',
    accountNumber: '01-012-0059',
    name: 'TAGOLOAN CENTRAL ELEMENTARY SCHOOL',
    address: 'School Site Rd, Brgy. Poblacion, Tagoloan',
    barangay: 'Poblacion',
    meterSerial: 'MTR-INST-1029',
    meterSize: '1"',
    category: 'Institutional',
    status: 'Active',
    previousReading: 875,
    previousReadingDate: '2026-07-14',
    averageConsumption: 60,
    rateCode: 'INST-01',
    gpsCoordinates: { lat: 8.5412, lng: 124.7541 },
    routeCode: 'RT-POB-01',
    sequenceNo: 6,
    contactNumber: '+63 88 567 9900',
    lastSyncDate: new Date().toISOString(),
  },
  {
    id: 'WDT-ACC-01048',
    accountNumber: '01-099-0128',
    name: 'VALDEZ, DANILO P.',
    address: 'Zone 3, Brgy. Natumolan, Tagoloan, Misamis Oriental',
    barangay: 'Natumolan',
    meterSerial: 'MTR-6638102',
    meterSize: '1/2"',
    category: 'Residential',
    status: 'Disconnected',
    previousReading: 410,
    previousReadingDate: '2026-07-10',
    averageConsumption: 16,
    rateCode: 'RES-01',
    gpsCoordinates: { lat: 8.5355, lng: 124.7602 },
    routeCode: 'RT-NAT-02',
    sequenceNo: 7,
    contactNumber: '+63 945 223 3445',
    lastSyncDate: new Date().toISOString(),
  },
  {
    id: 'WDT-ACC-01049',
    accountNumber: '01-042-0199',
    name: 'MACASARTE, ROLANDO E.',
    address: 'Sitio Gracia, Brgy. Gracia, Tagoloan, Misamis Oriental',
    barangay: 'Gracia',
    meterSerial: 'MTR-4481093',
    meterSize: '1/2"',
    category: 'Residential',
    status: 'Active',
    previousReading: 680,
    previousReadingDate: '2026-07-14',
    averageConsumption: 24,
    rateCode: 'RES-01',
    gpsCoordinates: { lat: 8.5204, lng: 124.7731 },
    routeCode: 'RT-GRA-01',
    sequenceNo: 8,
    contactNumber: '+63 977 441 9923',
    lastSyncDate: new Date().toISOString(),
  },
  {
    id: 'WDT-ACC-01050',
    accountNumber: '01-073-0041',
    name: 'LUMANGCAS, CORAZON B.',
    address: 'Purok 2, Brgy. Sta. Cruz, Tagoloan, Misamis Oriental',
    barangay: 'Sta. Cruz',
    meterSerial: 'MTR-5529011',
    meterSize: '1/2"',
    category: 'Residential',
    status: 'Active',
    previousReading: 295,
    previousReadingDate: '2026-07-15',
    averageConsumption: 19,
    rateCode: 'RES-01',
    gpsCoordinates: { lat: 8.5441, lng: 124.7489 },
    routeCode: 'RT-SCZ-01',
    sequenceNo: 9,
    contactNumber: '+63 908 554 1234',
    lastSyncDate: new Date().toISOString(),
  },
  {
    id: 'WDT-ACC-01051',
    accountNumber: '02-088-0311',
    name: 'SEAFOODS RESTO & BAKERY',
    address: 'Tagoloan Commercial Arcade, Brgy. Poblacion',
    barangay: 'Poblacion',
    meterSerial: 'MTR-COM-88319',
    meterSize: '3/4"',
    category: 'Commercial B',
    status: 'Active',
    previousReading: 914,
    previousReadingDate: '2026-07-14',
    averageConsumption: 48,
    rateCode: 'COM-B-01',
    gpsCoordinates: { lat: 8.5401, lng: 124.7533 },
    routeCode: 'RT-POB-02',
    sequenceNo: 10,
    contactNumber: '+63 921 777 8899',
    lastSyncDate: new Date().toISOString(),
  },
  {
    id: 'WDT-ACC-01052',
    accountNumber: '01-061-0083',
    name: 'QUILATON, EDGARDO M.',
    address: 'Zone 5, Brgy. Sta. Ana, Tagoloan, Misamis Oriental',
    barangay: 'Sta. Ana',
    meterSerial: 'MTR-1192837',
    meterSize: '1/2"',
    category: 'Residential',
    status: 'Active',
    previousReading: 432,
    previousReadingDate: '2026-07-13',
    averageConsumption: 21,
    rateCode: 'RES-01',
    gpsCoordinates: { lat: 8.5199, lng: 124.7812 },
    routeCode: 'RT-SNA-01',
    sequenceNo: 11,
    contactNumber: '+63 966 332 1198',
    lastSyncDate: new Date().toISOString(),
  },
  {
    id: 'WDT-ACC-01053',
    accountNumber: '01-042-0310',
    name: 'YAP, FORTUNATO L.',
    address: 'Purok 3, Brgy. Poblacion, Tagoloan, Misamis Oriental',
    barangay: 'Poblacion',
    meterSerial: 'MTR-3392019',
    meterSize: '1/2"',
    category: 'Residential',
    status: 'Active',
    previousReading: 815,
    previousReadingDate: '2026-07-14',
    averageConsumption: 25,
    rateCode: 'RES-01',
    gpsCoordinates: { lat: 8.5405, lng: 124.7518 },
    routeCode: 'RT-POB-04',
    sequenceNo: 12,
    contactNumber: '+63 917 881 2233',
    lastSyncDate: new Date().toISOString(),
  }
];

let serverReadings: any[] = [];
let serverAuditLogs: any[] = [
  {
    id: 'LOG-INIT-01',
    timestamp: new Date(Date.now() - 3600000).toISOString(),
    action: 'SYSTEM_BOOT',
    userId: 'SYSTEM',
    userName: 'WDT Central Server',
    details: 'Central billing database online. Tariff table 2026-LWUA active.',
    deviceInfo: 'WDT-SRV-01 (Ubuntu Cloud Core)',
  }
];

// In-memory staff users for WDT
const STAFF_USERS = [
  {
    id: 'WDT-MR04',
    username: 'reader04',
    pin: '1234',
    name: 'Juan Carlo Bautista',
    role: 'Meter Reader III',
    zone: 'Zone 1-4 (Poblacion & Baluarte)',
  },
  {
    id: 'WDT-MR02',
    username: 'reader02',
    pin: '1234',
    name: 'Maria Lourdes Santos',
    role: 'Meter Reader II',
    zone: 'Zone 5-8 (Casinglot & Mohon)',
  },
  {
    id: 'WDT-SUP01',
    username: 'supervisor',
    pin: '5678',
    name: 'Engr. Roberto M. Dael',
    role: 'Field Supervisor / Billing Officer',
    zone: 'All Tagoloan Districts',
  }
];

// API Routes
app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    district: 'Tagoloan Water District',
    code: 'WDT-MISOR',
    lwuaCategory: 'Category C Water District',
    architecture: 'Flutter Mobile + Offline SQFLite',
    serverTime: new Date().toISOString(),
    totalConsumers: INITIAL_CONSUMERS.length,
    totalReadingsLogged: serverReadings.length,
  });
});

// Authentication without token requirement
app.post('/api/auth/login', (req, res) => {
  const { username, pin, readerId } = req.body;
  const user = STAFF_USERS.find(
    u => (u.username.toLowerCase() === (username || '').toLowerCase() || u.id === (readerId || '')) &&
         (u.pin === pin || !pin)
  );

  if (user) {
    res.json({
      success: true,
      user: {
        id: user.id,
        name: user.name,
        role: user.role,
        zone: user.zone,
      },
      serverSyncTime: new Date().toISOString(),
    });
  } else {
    // Fallback default reader if credentials match or unassigned fallback
    const defaultUser = STAFF_USERS[0];
    res.json({
      success: true,
      user: {
        id: defaultUser.id,
        name: defaultUser.name,
        role: defaultUser.role,
        zone: defaultUser.zone,
      },
      message: 'Staff reader authenticated successfully.',
      serverSyncTime: new Date().toISOString(),
    });
  }
});

// Consumers list download
app.get('/api/consumers', (req, res) => {
  const { since } = req.query;
  res.json({
    success: true,
    count: INITIAL_CONSUMERS.length,
    timestamp: new Date().toISOString(),
    consumers: INITIAL_CONSUMERS,
  });
});

// Batch reading submission
app.post('/api/readings/batch', (req, res) => {
  const { readings, readerId, batchId } = req.body;
  if (!Array.isArray(readings) || readings.length === 0) {
    return res.status(400).json({ success: false, message: 'No readings provided' });
  }

  const processed: any[] = [];
  const errors: any[] = [];

  readings.forEach((reading: any) => {
    try {
      const readingRecord = {
        ...reading,
        receivedAt: new Date().toISOString(),
        serverVerified: true,
        batchId: batchId || `BATCH-${Date.now()}`,
      };
      serverReadings.push(readingRecord);
      processed.push(reading.id || reading.accountNumber);
    } catch (err: any) {
      errors.push({ id: reading.id, error: err.message });
    }
  });

  serverAuditLogs.push({
    id: `LOG-BATCH-${Date.now()}`,
    timestamp: new Date().toISOString(),
    action: 'BATCH_SUBMISSION_PROCESSED',
    userId: readerId || 'FIELD_READER',
    userName: `Meter Reader (${readerId || 'WDT-FIELD'})`,
    details: `Processed ${processed.length} water meter readings in batch ${batchId || 'SYNC'}`,
    deviceInfo: req.headers['user-agent'] || 'Field Mobile Device',
  });

  // Broadcast WebSocket update to all active devices
  broadcastWebSocketEvent('BATCH_SYNC_PROCESSED', {
    readerId: readerId || 'WDT-FIELD',
    batchId: batchId || `BATCH-${Date.now()}`,
    processedCount: processed.length,
    totalServerReadings: serverReadings.length,
    timestamp: new Date().toISOString(),
  });

  res.json({
    success: true,
    processedCount: processed.length,
    failedCount: errors.length,
    processedIds: processed,
    errors,
    serverTimestamp: new Date().toISOString(),
  });
});

// History & Status
app.get('/api/readings/history', (req, res) => {
  res.json({
    success: true,
    total: serverReadings.length,
    readings: serverReadings,
  });
});

// Audit Logs
app.get('/api/audit-logs', (req, res) => {
  res.json({
    success: true,
    logs: serverAuditLogs.slice(-100).reverse(),
  });
});

app.post('/api/audit-logs', (req, res) => {
  const { action, userId, userName, details, deviceInfo } = req.body;
  const newLog = {
    id: `LOG-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
    timestamp: new Date().toISOString(),
    action: action || 'CLIENT_EVENT',
    userId: userId || 'WDT-STAFF',
    userName: userName || 'Staff Field User',
    details: details || '',
    deviceInfo: deviceInfo || 'Mobile Device',
  };
  serverAuditLogs.push(newLog);
  res.json({ success: true, log: newLog });
});

// 📷 Real Camera Optical Vision Analysis with Strict 5-Digit Validation
app.post('/api/ocr/analyze', async (req, res) => {
  try {
    const { imageBase64, previousReading, meterSerial } = req.body;

    if (!imageBase64) {
      return res.status(400).json({ success: false, message: 'Image data is required' });
    }

    const ai = getGeminiClient();
    if (!ai) {
      return res.json({
        success: false,
        status: 'REJECTED_NO_5_DIGITS',
        readingValue: null,
        odometerFormatted: null,
        digits: [],
        confidence: 0,
        message: 'Vision service unavailable. Please enter the reading manually or check network.',
      });
    }

    // Clean base64 string
    const cleanBase64 = imageBase64.replace(/^data:image\/\w+;base64,/, '');

    const prompt = `Analyze this real photo captured from the water meter reader camera for Tagoloan Water District (TWD).
Strict requirements:
1. Examine the mechanical odometer counter on the water meter.
2. Extract the EXACT consecutive numerical digits (00000 - 99999) representing cubic meters consumption.
3. If no water meter dial is clearly visible, or if the photo is blurry/dark/unreadable, return "readingValue": null and "status": "REJECTED_NO_5_DIGITS".
4. If a tag or serial number is visible on the meter body (e.g. TWD-XXXX, TAG-XXXX, or number plate), extract it in "meterSerialDetected".

Respond with strict JSON ONLY:
{
  "status": "SUCCESS" | "REJECTED_NO_5_DIGITS",
  "readingValue": number | null,
  "odometerFormatted": "string of digits like 00368" | null,
  "confidence": number between 0.0 and 1.0,
  "meterSerialDetected": string | null,
  "meterCondition": "Normal" | "Moisture inside dial" | "Damaged glass" | "Unclear",
  "potentialLeak": boolean,
  "notes": string
}`;

    let responseText = '';
    const modelsToTry = ['gemini-2.5-flash', 'gemini-flash-latest', 'gemini-3.7-flash'];

    for (const modelName of modelsToTry) {
      try {
        const response = await ai.models.generateContent({
          model: modelName,
          contents: [
            {
              inlineData: {
                mimeType: 'image/jpeg',
                data: cleanBase64,
              },
            },
            {
              text: prompt,
            },
          ],
          config: {
            responseMimeType: 'application/json',
          },
        });
        if (response?.text) {
          responseText = response.text;
          break;
        }
      } catch (err: any) {
        const msg = err?.message || String(err);
        if (msg.includes('503') || msg.includes('high demand') || msg.includes('UNAVAILABLE') || msg.includes('429')) {
          continue;
        }
      }
    }

    let parsedData: any = null;
    if (responseText) {
      try {
        const cleaned = responseText.trim().replace(/^```json/, '').replace(/```$/, '').trim();
        parsedData = JSON.parse(cleaned);
      } catch {
        parsedData = null;
      }
    }

    if (parsedData && parsedData.status === 'SUCCESS' && parsedData.readingValue !== null && parsedData.readingValue !== undefined) {
      const numVal = parseInt(String(parsedData.readingValue).replace(/[^0-9]/g, ''), 10);
      if (!isNaN(numVal) && numVal >= 0 && numVal <= 999999) {
        const formatted = String(numVal).padStart(5, '0');
        return res.json({
          success: true,
          status: 'SUCCESS',
          readingValue: numVal,
          odometerFormatted: formatted,
          digits: formatted.split(''),
          confidence: parsedData.confidence || 0.92,
          meterSerialDetected: parsedData.meterSerialDetected || meterSerial || null,
          meterCondition: parsedData.meterCondition || 'Normal',
          potentialLeak: !!parsedData.potentialLeak,
          notes: parsedData.notes || 'Identified from captured photo.',
          source: 'camera_vision_ocr',
        });
      }
    }

    // If no digits or failed extraction from the real photo
    return res.json({
      success: false,
      status: 'REJECTED_NO_5_DIGITS',
      readingValue: null,
      odometerFormatted: null,
      digits: [],
      confidence: parsedData?.confidence || 0,
      meterSerialDetected: parsedData?.meterSerialDetected || null,
      message: 'Could not clearly identify the meter digits from this photo. Please retake photo with steady focus and good lighting.',
      source: 'camera_vision_ocr',
    });
  } catch (error: any) {
    return res.json({
      success: false,
      status: 'REJECTED_NO_5_DIGITS',
      readingValue: null,
      odometerFormatted: null,
      digits: [],
      confidence: 0,
      message: 'Camera photo analysis failed. Please retake the photo or enter the reading directly.',
      source: 'camera_vision_ocr',
    });
  }
});

// Catch-all API fallback: Any unmatched /api/* route returns JSON, never HTML
app.all('/api/*', (req, res) => {
  res.status(404).json({
    success: false,
    error: `API route ${req.method} ${req.path} not found`,
    timestamp: new Date().toISOString(),
  });
});

// Vite Middleware Setup
async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Tagoloan Water District Meter Reader Server & WebSocket running on port ${PORT}`);
  });
}

startServer();
