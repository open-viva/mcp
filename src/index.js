#!/usr/bin/env node
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { ClasseViva } from './client.js';
import { registerTools } from './tools.js';

const cv = new ClasseViva();
const server = new McpServer({ name: 'classeviva', version: '1.0.0' });

// local runtime saves attachments to disk
registerTools(server, cv, {
  saveAttachment: (c, { evtCode, pubId, attachNum, name }) =>
    c.downloadNoticeAttachment(evtCode, pubId, attachNum, name),
});

await server.connect(new StdioServerTransport());
console.error('classeviva mcp ready');
