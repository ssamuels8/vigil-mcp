// Checks for the Express Test 1 tasks. Run from the Express checkout: node check.cjs <task>
const from = { paths: [process.cwd()] };
const express = require(process.cwd());
const request = require(require.resolve('supertest', from));
const fail = (why) => { console.error('CHECK FAILED:', why); process.exit(1); };
const get = (app) => new Promise((resolve) => request(app).get('/').end((err, res) => resolve(err ? fail(err.message) : res)));

const checks = {
  async nocontent() {
    const app = express(); let chainable = false;
    app.get('/', (req, res) => {
      res.set('Content-Type', 'text/plain').set('Content-Length', '999').set('Transfer-Encoding', 'chunked');
      chainable = res.noContent() === res;
    });
    const res = await get(app);
    if (res.status !== 204 || res.text || !chainable) fail('noContent status, body or chainability');
    for (const header of ['content-type', 'content-length', 'transfer-encoding']) if (res.headers[header] !== undefined) fail('noContent retained ' + header);
  },
  async poweredby() {
    const a = express(); a.get('/', (req, res) => res.send('ok'));
    const b = express(); b.set('powered by', 'Acme'); b.get('/', (req, res) => res.send('ok'));
    const c = express(); c.set('powered by', 'Acme'); c.disable('x-powered-by'); c.get('/', (req, res) => res.send('ok'));
    const [ra, rb, rc] = [await get(a), await get(b), await get(c)];
    if (ra.headers['x-powered-by'] !== 'Express') fail(`default is ${ra.headers['x-powered-by']}`);
    if (rb.headers['x-powered-by'] !== 'Acme') fail(`custom is ${rb.headers['x-powered-by']}`);
    if (rc.headers['x-powered-by'] !== undefined) fail('header present when disabled');
  },
  async etag() {
    const on = express(); on.get('/', (req, res) => res.send('ok'));
    const off = express(); off.set('etag', 'none'); off.get('/', (req, res) => res.send('ok'));
    const [ron, roff] = [await get(on), await get(off)];
    if (!ron.headers.etag) fail('default lost its ETag');
    if (roff.headers.etag) fail("etag 'none' still sends an ETag");
  },
};
(checks[process.argv[2]] ?? (() => fail('unknown task')))().catch((e) => fail(e.message));
