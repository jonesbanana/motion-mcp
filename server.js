/**
 * Motion MCP Server
 * Wraps the Motion REST API (api.usemotion.com) as an MCP server
 * so it can be added as a custom connector in Claude.ai
 *
 * Setup:
 *   1. npm install
 *   2. Set MOTION_API_KEY environment variable
 *   3. node server.js
 *   4. Host on Railway / Render / any public HTTPS host
 *   5. Add the public URL to Claude.ai → Customize → Connectors
 */

import express from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import { z } from "zod";

// ── Config ────────────────────────────────────────────────────────────────────

const MOTION_API_BASE = "https://api.usemotion.com/v1";
const PORT = process.env.PORT || 3000;

function getApiKey() {
  const key = process.env.MOTION_API_KEY;
  if (!key) throw new Error("MOTION_API_KEY environment variable is not set");
  return key;
}

// ── Motion API helper ─────────────────────────────────────────────────────────

async function motionRequest(path, { method = "GET", body, params } = {}) {
  const url = new URL(`${MOTION_API_BASE}${path}`);

  if (params) {
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== "") {
        if (Array.isArray(v)) v.forEach((item) => url.searchParams.append(k, item));
        else url.searchParams.set(k, String(v));
      }
    });
  }

  const res = await fetch(url.toString(), {
    method,
    headers: {
      "X-API-Key": getApiKey(),
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Motion API error ${res.status}: ${text}`);
  }
  return text ? JSON.parse(text) : {};
}

// ── MCP Server ────────────────────────────────────────────────────────────────

const server = new McpServer({
  name: "motion-mcp",
  version: "1.0.0",
});

// ── WORKSPACES ────────────────────────────────────────────────────────────────

server.tool("list_workspaces", "List all Motion workspaces the user belongs to", {}, async () => {
  const data = await motionRequest("/workspaces");
  return {
    content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
  };
});

// ── TASKS ─────────────────────────────────────────────────────────────────────

server.tool(
  "list_tasks",
  "List tasks in Motion, optionally filtered by workspace, project, assignee, status, label, or name",
  {
    workspaceId: z.string().optional().describe("Filter by workspace ID"),
    projectId: z.string().optional().describe("Filter by project ID"),
    assigneeId: z.string().optional().describe("Filter by assignee user ID"),
    status: z.array(z.string()).optional().describe("Filter by status names (e.g. ['In Progress'])"),
    includeAllStatuses: z.boolean().optional().describe("Include tasks of all statuses"),
    label: z.string().optional().describe("Filter by label name"),
    name: z.string().optional().describe("Filter tasks whose name contains this string (case-insensitive)"),
    cursor: z.string().optional().describe("Pagination cursor from a previous response"),
  },
  async (params) => {
    const data = await motionRequest("/tasks", { params });
    return {
      content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
    };
  }
);

server.tool(
  "get_task",
  "Get a single task by its ID",
  {
    taskId: z.string().describe("The ID of the task to retrieve"),
  },
  async ({ taskId }) => {
    const data = await motionRequest(`/tasks/${taskId}`);
    return {
      content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
    };
  }
);

server.tool(
  "create_task",
  "Create a new task in Motion",
  {
    name: z.string().describe("Task name (required)"),
    workspaceId: z.string().describe("Workspace ID to create the task in (required)"),
    description: z.string().optional().describe("Task description (HTML supported)"),
    dueDate: z.string().optional().describe("Due date in ISO 8601 format (e.g. 2026-06-15T00:00:00Z)"),
    duration: z.union([z.number(), z.literal("NONE"), z.literal("REMINDER")]).optional().describe("Duration in minutes, or NONE / REMINDER"),
    deadlineType: z.enum(["HARD", "SOFT", "NONE"]).optional().describe("HARD, SOFT (default), or NONE"),
    priority: z.enum(["ASAP", "HIGH", "MEDIUM", "LOW"]).optional().describe("Task priority"),
    projectId: z.string().optional().describe("Project to assign the task to"),
    assigneeId: z.string().optional().describe("User ID to assign the task to"),
    label: z.string().optional().describe("Label name to apply to the task"),
    startOn: z.string().optional().describe("Date when the task should start (YYYY-MM-DD)"),
    status: z.string().optional().describe("Status name for the task"),
  },
  async ({ assigneeId, label, ...rest }) => {
    const body = {
      ...rest,
      ...(assigneeId ? { assigneeId } : {}),
      ...(label ? { label } : {}),
    };
    const data = await motionRequest("/tasks", { method: "POST", body });
    return {
      content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
    };
  }
);

server.tool(
  "update_task",
  "Update an existing task in Motion",
  {
    taskId: z.string().describe("The ID of the task to update"),
    name: z.string().optional().describe("New task name"),
    description: z.string().optional().describe("New task description (HTML supported)"),
    dueDate: z.string().optional().describe("New due date in ISO 8601 format"),
    duration: z.union([z.number(), z.literal("NONE"), z.literal("REMINDER")]).optional().describe("New duration in minutes, or NONE / REMINDER"),
    deadlineType: z.enum(["HARD", "SOFT", "NONE"]).optional().describe("HARD, SOFT, or NONE"),
    priority: z.enum(["ASAP", "HIGH", "MEDIUM", "LOW"]).optional().describe("New priority"),
    status: z.string().optional().describe("New status name"),
    label: z.string().optional().describe("New label name"),
  },
  async ({ taskId, ...rest }) => {
    const data = await motionRequest(`/tasks/${taskId}`, { method: "PATCH", body: rest });
    return {
      content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
    };
  }
);

server.tool(
  "delete_task",
  "Delete a task from Motion",
  {
    taskId: z.string().describe("The ID of the task to delete"),
  },
  async ({ taskId }) => {
    await motionRequest(`/tasks/${taskId}`, { method: "DELETE" });
    return {
      content: [{ type: "text", text: `Task ${taskId} deleted successfully.` }],
    };
  }
);

server.tool(
  "move_task",
  "Move a task to a different workspace or project",
  {
    taskId: z.string().describe("The ID of the task to move"),
    workspaceId: z.string().describe("The ID of the destination workspace"),
    projectId: z.string().optional().describe("The ID of the destination project (optional)"),
  },
  async ({ taskId, ...body }) => {
    const data = await motionRequest(`/tasks/${taskId}/move`, { method: "POST", body });
    return {
      content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
    };
  }
);

// ── PROJECTS ──────────────────────────────────────────────────────────────────

server.tool(
  "list_projects",
  "List all projects in a Motion workspace",
  {
    workspaceId: z.string().describe("The workspace ID to list projects from"),
  },
  async (params) => {
    const data = await motionRequest("/projects", { params });
    return {
      content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
    };
  }
);

server.tool(
  "get_project",
  "Get a single project by its ID",
  {
    projectId: z.string().describe("The ID of the project"),
  },
  async ({ projectId }) => {
    const data = await motionRequest(`/projects/${projectId}`);
    return {
      content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
    };
  }
);

server.tool(
  "create_project",
  "Create a new project in Motion",
  {
    name: z.string().describe("Project name (required)"),
    workspaceId: z.string().describe("Workspace ID (required)"),
    description: z.string().optional().describe("Project description"),
    status: z.string().optional().describe("Initial status name"),
    dueDate: z.string().optional().describe("Due date in ISO 8601 format"),
    label: z.string().optional().describe("Label to apply"),
  },
  async (body) => {
    const data = await motionRequest("/projects", { method: "POST", body });
    return {
      content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
    };
  }
);

// ── USERS ─────────────────────────────────────────────────────────────────────

server.tool(
  "list_users",
  "List all users in a Motion workspace",
  {
    workspaceId: z.string().describe("The workspace ID to list users from"),
  },
  async (params) => {
    const data = await motionRequest("/users", { params });
    return {
      content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
    };
  }
);

server.tool("get_my_user", "Get the current authenticated user's profile", {}, async () => {
  const data = await motionRequest("/users/me");
  return {
    content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
  };
});

// ── SCHEDULES ─────────────────────────────────────────────────────────────────

server.tool("get_schedules", "Get available schedules in Motion", {}, async () => {
  const data = await motionRequest("/schedules");
  return {
    content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
  };
});

// ── STATUSES ──────────────────────────────────────────────────────────────────

server.tool(
  "get_statuses",
  "Get all task statuses for a Motion workspace",
  {
    workspaceId: z.string().describe("The workspace ID to get statuses for"),
  },
  async (params) => {
    const data = await motionRequest("/statuses", { params });
    return {
      content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
    };
  }
);

// ── COMMENTS ─────────────────────────────────────────────────────────────────

server.tool(
  "get_comments",
  "Get comments on a Motion task",
  {
    taskId: z.string().describe("The task ID to get comments for"),
  },
  async (params) => {
    const data = await motionRequest("/comments", { params });
    return {
      content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
    };
  }
);

server.tool(
  "create_comment",
  "Add a comment to a Motion task",
  {
    taskId: z.string().describe("The task ID to comment on"),
    content: z.string().describe("The comment text (HTML supported)"),
  },
  async (body) => {
    const data = await motionRequest("/comments", { method: "POST", body });
    return {
      content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
    };
  }
);

// ── RECURRING TASKS ───────────────────────────────────────────────────────────

server.tool(
  "list_recurring_tasks",
  "List recurring tasks in a Motion workspace",
  {
    workspaceId: z.string().describe("The workspace ID to list recurring tasks from"),
  },
  async (params) => {
    const data = await motionRequest("/recurring-tasks", { params });
    return {
      content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
    };
  }
);

// ── Express + SSE transport ───────────────────────────────────────────────────

const app = express();
app.use(express.json());

// Health check
app.get("/", (req, res) => {
  res.json({ status: "ok", name: "motion-mcp", version: "1.0.0" });
});

// MCP over SSE (required for Claude.ai remote connectors)
const transports = {};

app.get("/mcp", async (req, res) => {
  const transport = new SSEServerTransport("/mcp/messages", res);
  transports[transport.sessionId] = transport;
  res.on("close", () => delete transports[transport.sessionId]);
  await server.connect(transport);
});

app.post("/mcp/messages", async (req, res) => {
  const sessionId = req.query.sessionId;
  const transport = transports[sessionId];
  if (!transport) return res.status(400).json({ error: "Unknown sessionId" });
  await transport.handlePostMessage(req, res, req.body);
});

app.listen(PORT, () => {
  console.log(`✅ Motion MCP server running on port ${PORT}`);
  console.log(`   MCP endpoint: http://localhost:${PORT}/mcp`);
  console.log(`   Health check: http://localhost:${PORT}/`);
});
