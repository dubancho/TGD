import fs from 'node:fs';
import https from 'node:https';

export const agent = new https.Agent({ rejectUnauthorized: true });
export const internal = new https.Agent({ ca: fs.readFileSync('certs/ca.pem') });
export const strict = process.env.NODE_TLS_REJECT_UNAUTHORIZED !== '0';
export const options = { rejectUnauthorized: process.env.NODE_ENV === 'production' };
