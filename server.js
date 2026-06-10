/**
 * Motion MCP Server — Streamable HTTP transport
 * Compatible with Claude.ai custom connectors
 */

import express from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";

const MOTION_API_BASE = "https://api.usemotion.com/v1";
const PORT = process.env.PORT || 3000;

function getApiKey() {
  const key = process.env.MOTION_API_KEY;
  if (!key) throw new Error("MOTION_API_KEY environment variable is not set");
  return key;
}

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
  if (!res.ok) throw new Error(`Motion API error ${res.status}: ${text}`);
  return text ? JSON.parse(text) : {};
}

function createServer() {
  const server = new McpServer({ name: "motion-mcp", version: "1.0.0" });

  server.tool("list_workspaces", "List all Motion workspaces the user belongs to", {}, async () => {
    const data = await motionRequest("/workspaces");
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
  });

  server.tool("list_tasks", "List tasks in Motion, optionally filtered by workspace, project, assignee, status, label, or name", {
    workspaceId: z.string().optional().describe("Filter by workspace ID"),
    projectId: z.string().optional().describe("Filter by project ID"),
    assigneeId: z.string().optional().describe("Filter by assignee user ID"),
    status: z.array(z.string()).optional().describe("Filter by status names"),
    includeAllStatuses: z.boolean().optional().describe("Include tasks of all statuses"),
    label: z.string().optional().describe("Filter by label name"),
    name: z.string().optional().describe("Filter tasks whose name contains this string"),
    cursor: z.string().optional().describe("Pagination cursor from a previous response"),
  }, async (params) => {
    const data = await motionRequest("/tasks", { params });
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
  });

  server.tool("get_task", "Get a single task by its ID", {
    taskId: z.string().describe("The ID of the task to retrieve"),
  }, async ({ taskId }) => {
    const data = await motionRequest(`/tasks/${taskId}`);
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
  });

  server.tool("create_task", "Create a new task in Motion", {
    name: z.string().describe("Task name"),
    workspaceId: z.string().describe("Workspace ID"),
    description: z.string().optional().describe("Task description"),
    dueDate: z.string().optional().describe("Due date in ISO 8601 format"),
    duration: z.union([z.number(), z.literal("NONE"), z.literal("REMINDER")]).optional().describe("Duration in minutes, or NONE / REMINDER"),
    deadlineType: z.enum(["HARD", "SOFT", "NONE"]).optional().describe("HARD, SOFT, or NONE"),
    priority: z.enum(["ASAP", "HIGH", "MEDIUM", "LOW"]).optional().describe("Task priority"),
    projectId: z.string().optional().describe("Project to assign the task to"),
    assigneeId: z.string().optional().describe("User ID to assign the task to"),
    label: z.string().optional().describe("Label name"),
    startOn: z.string().optional().describe("Start date YYYY-MM-DD"),
    status: z.string().optional().describe("Status name"),
  }, async (body) => {
    const data = await motionRequest("/tasks", { method: "POST", body });
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
  });

  server.tool("update_task", "Update an existing task in Motion", {
    taskId: z.string().describe("The ID of the task to update"),
    name: z.string().optional().describe("New task name"),
    description: z.string().optional().describe("New description"),
    dueDate: z.string().optional().describe("New due date ISO 8601"),
    duration: z.union([z.number(), z.literal("NONE"), z.literal("REMINDER")]).optional(),
    deadlineType: z.enum(["HARD", "SOFT", "NONE"]).optional(),
    priority: z.enum(["ASAP", "HIGH", "MEDIUM", "LOW"]).optional(),
    status: z.string().optional().describe("New status name"),
    label: z.string().optional().describe("New label name"),
  }, async ({ taskId, ...rest }) => {
    const data = await motionRequest(`/tasks/${taskId}`, { method: "PATCH", body: rest });
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
  });

  server.tool("delete_task", "Delete a task from Motion", {
    taskId: z.string().describe("The ID of the task to delete"),
  }, async ({ taskId }) => {
    await motionRequest(`/tasks/${taskId}`, { method: "DELETE" });
    return { content: [{ type: "text", text: `Task ${taskId} deleted successfully.` }] };
  });

  server.tool("move_task", "Move a task to a different workspace or project", {
    taskId: z.string().describe("The ID of the task to move"),
    workspaceId: z.string().describe("Destination workspace ID"),
    projectId: z.string().optional().describe("Destination project ID"),
  }, async ({ taskId, ...body }) => {
    const data = await motionRequest(`/tasks/${taskId}/move`, { method: "POST", body });
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
  });

  server.tool("list_projects", "List all projects in a Motion workspace", {
    workspaceId: z.string().describe("The workspace ID"),
  }, async (params) => {
    const data = await motionRequest("/projects", { params });
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
  });

  server.tool("get_project", "Get a single project by its ID", {
    projectId: z.string().describe("The project ID"),
  }, async ({ projectId }) => {
    const data = await motionRequest(`/projects/${projectId}`);
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
  });

  server.tool("create_project", "Create a new project in Motion", {
    name: z.string().describe("Project name"),
    workspaceId: z.string().describe("Workspace ID"),
    description: z.string().optional(),
    status: z.string().optional(),
    dueDate: z.string().optional(),
    label: z.string().optional(),
  }, async (body) => {
    const data = await motionRequest("/projects", { method: "POST", body });
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
  });

  server.tool("list_users", "List all users in a Motion workspace", {
    workspaceId: z.string().describe("The workspace ID"),
  }, async (params) => {
    const data = await motionRequest("/users", { params });
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
  });

  server.tool("get_my_user", "Get the current authenticated Motion user", {}, async () => {
    const data = await motionRequest("/users/me");
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
  });

  server.tool("get_statuses", "Get all task statuses for a Motion workspace", {
    workspaceId: z.string().describe("The workspace ID"),
  }, async (params) => {
    const data = await motionRequest("/statuses", { params });
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
  });

  server.tool("get_schedules", "Get available schedules in Motion", {}, async () => {
    const data = await motionRequest("/schedules");
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
  });

  server.tool("get_comments", "Get comments on a Motion task", {
    taskId: z.string().describe("The task ID"),
  }, async (params) => {
    const data = await motionRequest("/comments", { params });
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
  });

  server.tool("create_comment", "Add a comment to a Motion task", {
    taskId: z.string().describe("The task ID"),
    content: z.string().describe("Comment text"),
  }, async (body) => {
    const data = await motionRequest("/comments", { method: "POST", body });
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
  });

  server.tool("list_recurring_tasks", "List recurring tasks in a Motion workspace", {
    workspaceId: z.string().describe("The workspace ID"),
  }, async (params) => {
    const data = await motionRequest("/recurring-tasks", { params });
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
  });

  return server;
}

// Express app
const app = express();
app.use(express.json());

app.get("/", (req, res) => {
  res.json({ status: "ok", name: "motion-mcp", version: "1.0.0" });
});

// Streamable HTTP — single stateless endpoint
app.all("/mcp", async (req, res) => {
  try {
    const server = createServer();
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined, // stateless
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
    res.on("close", () => server.close().catch(() => {}));
  } catch (err) {
    console.error("MCP error:", err);
    if (!res.headersSent) {
      res.status(500).json({ error: err.message });
    }
  }
});

app.listen(PORT, () => {
  console.log(`✅ Motion MCP server running on port ${PORT}`);
  console.log(`   MCP endpoint: http://localhost:${PORT}/mcp`);
});
