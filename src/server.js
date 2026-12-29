import { readFile } from 'node:fs/promises';
import http from 'node:http';
import { isLine } from './vision/parking.js';

const PUBLIC = new URL('../public/', import.meta.url);
const STATIC = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/ui.js': ['ui.js', 'text/javascript; charset=utf-8'],
};
const MAX_BODY = 10_000;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function readJson(request) {
  let body = '';
  for await (const chunk of request) {
    body += chunk;
    if (body.length > MAX_BODY) throw new HttpError(413, 'Request too large');
  }
  try {
    return JSON.parse(body);
  } catch {
    throw new HttpError(400, 'Invalid JSON');
  }
}

/**
 * Local interface server.
 * @param {import('./app.js').ParkingApp} app
 */
export function createServer(app) {
  const sendState = (response) => {
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify(app.state));
  };

  const routes = {
    'GET /api/state': (_request, response) => sendState(response),
    'GET /api/frame': (_request, response) => {
      if (!app.frame) throw new HttpError(404, 'No frame yet');
      response.writeHead(200, { 'Content-Type': 'image/bmp' });
      response.end(app.frame);
    },
    'POST /api/start': (_request, response) => {
      app.start();
      sendState(response);
    },
    'POST /api/check': (_request, response) => {
      app.checkNow();
      sendState(response);
    },
    'POST /api/setup': (_request, response) => {
      app.openSetup();
      sendState(response);
    },
    'POST /api/stop': (_request, response) => {
      app.stop();
      sendState(response);
    },
    'PUT /api/line': async (request, response) => {
      const line = await readJson(request);
      if (!isLine(line)) throw new HttpError(400, 'The line is too short or invalid');
      app.setLine(line);
      sendState(response);
    },
  };

  return http.createServer(async (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      // Frames are private: other websites open in the browser must not reach them.
      const { host, origin } = request.headers;
      const allowed = [`127.0.0.1:${request.socket.localPort}`, `localhost:${request.socket.localPort}`];
      if (!allowed.includes(host) || (origin && origin !== `http://${host}`)) {
        throw new HttpError(403, 'Access denied');
      }
      const { pathname } = new URL(request.url, `http://${host}`);
      const route = routes[`${request.method} ${pathname}`];
      if (route) return await route(request, response);
      if (request.method === 'GET' && Object.hasOwn(STATIC, pathname)) {
        const [file, type] = STATIC[pathname];
        const data = await readFile(new URL(file, PUBLIC));
        response.writeHead(200, { 'Content-Type': type });
        return response.end(data);
      }
      throw new HttpError(404, 'Not found');
    } catch (error) {
      if (!error.status) console.error(error);
      if (response.headersSent) return response.destroy();
      response.writeHead(error.status ?? 500, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ error: error.status ? error.message : 'Internal error' }));
    }
  });
}
