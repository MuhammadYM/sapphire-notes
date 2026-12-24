#!/usr/bin/env node
// Minimal write-capable Postgres MCP server for this project.
// Exposes one tool: query(sql). Intended to run behind the Reversal proxy,
// which journals every write before it reaches here (see REVERSAL-SETUP.md).

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import pg from "pg";
import { config } from "dotenv";

// MCP servers are spawned with a minimal environment, so read .env ourselves.
config();

const databaseUrl = process.argv[2] ?? process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error("postgres-mcp-server: no connection string (argv[2] or DATABASE_URL)");
  process.exit(1);
}

const pool = new pg.Pool({ connectionString: databaseUrl });

const server = new Server(
  { name: "sapphire-notes/postgres", version: "0.1.0" },
  { capabilities: { tools: {} } },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: "query",
      description:
        "Execute a SQL statement against the sapphire_notes database. Reads and writes.",
      inputSchema: {
        type: "object",
        properties: { sql: { type: "string", description: "SQL to execute" } },
        required: ["sql"],
      },
    },
  ],
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  if (request.params.name !== "query") {
    throw new Error(`Unknown tool: ${request.params.name}`);
  }
  const sql = request.params.arguments?.sql;
  if (typeof sql !== "string" || sql.trim() === "") {
    throw new Error("query: 'sql' must be a non-empty string");
  }

  const client = await pool.connect();
  try {
    const result = await client.query(sql);
    const body = result.rows?.length
      ? JSON.stringify(result.rows, null, 2)
      : `${result.command ?? "OK"} ${result.rowCount ?? 0}`;
    return { content: [{ type: "text", text: body }], isError: false };
  } catch (error) {
    return {
      content: [{ type: "text", text: `error: ${error.message}` }],
      isError: true,
    };
  } finally {
    client.release();
  }
});

const transport = new StdioServerTransport();
await server.connect(transport);
