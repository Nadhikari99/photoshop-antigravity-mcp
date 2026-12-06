#!/usr/bin/env node
import { PhotoshopMCPServer } from './core/server.js';
import { Logger } from './utils/logger.js';

const logger = new Logger('Main');
let server: PhotoshopMCPServer | null = null;
let shuttingDown = false;

async function main(): Promise<void> {
  try {
    server = new PhotoshopMCPServer('1.0.0');
    await server.start();
  } catch (error) {
    logger.error('Failed to start Photoshop Antigravity MCP:', error);
    process.exit(1);
  }
}

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info(`Received ${signal}, shutting down`);
  if (server) {
    await server.stop();
    server = null;
  }
  process.exit(0);
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.stdin.on('end', () => void shutdown('stdio_closed'));

void main();
