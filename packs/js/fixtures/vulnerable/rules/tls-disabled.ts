import https from 'node:https';
import axios from 'axios';

process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'; // ✗
process.env['NODE_TLS_REJECT_UNAUTHORIZED'] = 0 as never; // ✗

export const agent = new https.Agent({
  rejectUnauthorized: false, // ✗
});

export const client = axios.create({ httpsAgent: new https.Agent({ 'rejectUnauthorized': false }) }); // ✗
https.globalAgent.options.rejectUnauthorized = false; // ✗
