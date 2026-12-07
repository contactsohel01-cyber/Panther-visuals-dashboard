import { readJson, writeJson, removeKey, listKeys } from "./storage/database.js";

const TASKS_KEY = "tasks";
const SESSIONS_KEY = "sessions";
const EXECUTIONS_KEY = "executions";
const CONFIG_KEY = "config";
const REPORTS_KEY = "reports";

export class StateManager {
  constructor() {
    this._cache = {};
  }

  // ---- Tasks ----

  async getAllTasks() {
    if (!this._cache[TASKS_KEY]) {
      this._cache[TASKS_KEY] = readJson(TASKS_KEY, {});
    }
    return this._cache[TASKS_KEY];
  }

  async getTask(taskId) {
    const tasks = await this.getAllTasks();
    return tasks[taskId] || null;
  }

  async setTask(taskId, task) {
    const tasks = await this.getAllTasks();
    tasks[taskId] = {
      ...task,
      id: taskId,
      updatedAt: new Date().toISOString(),
    };
    writeJson(TASKS_KEY, tasks);
    this._cache[TASKS_KEY] = tasks;
    return tasks[taskId];
  }

  async deleteTask(taskId) {
    const tasks = await this.getAllTasks();
    delete tasks[taskId];
    writeJson(TASKS_KEY, tasks);
    this._cache[TASKS_KEY] = tasks;
  }

  async getTasksByStatus(status) {
    const tasks = await this.getAllTasks();
    return Object.values(tasks).filter((t) => t.status === status);
  }

  async getTasksByDependency(depId) {
    const tasks = await this.getAllTasks();
    return Object.values(tasks).filter((t) => {
      const deps = t.dependencies || [];
      return deps.includes(depId);
    });
  }

  // ---- Sessions ----

  async getAllSessions() {
    if (!this._cache[SESSIONS_KEY]) {
      this._cache[SESSIONS_KEY] = readJson(SESSIONS_KEY, {});
    }
    return this._cache[SESSIONS_KEY];
  }

  async getSession(sessionId) {
    const sessions = await this.getAllSessions();
    return sessions[sessionId] || null;
  }

  async setSession(sessionId, session) {
    const sessions = await this.getAllSessions();
    sessions[sessionId] = {
      ...session,
      id: sessionId,
      updatedAt: new Date().toISOString(),
    };
    writeJson(SESSIONS_KEY, sessions);
    this._cache[SESSIONS_KEY] = sessions;
    return sessions[sessionId];
  }

  // ---- Executions ----

  async getAllExecutions() {
    if (!this._cache[EXECUTIONS_KEY]) {
      this._cache[EXECUTIONS_KEY] = readJson(EXECUTIONS_KEY, {});
    }
    return this._cache[EXECUTIONS_KEY];
  }

  async getExecution(executionId) {
    const executions = await this.getAllExecutions();
    return executions[executionId] || null;
  }

  async setExecution(executionId, execution) {
    const executions = await this.getAllExecutions();
    executions[executionId] = {
      ...execution,
      id: executionId,
      updatedAt: new Date().toISOString(),
    };
    writeJson(EXECUTIONS_KEY, executions);
    this._cache[EXECUTIONS_KEY] = executions;
    return executions[executionId];
  }

  async getExecutionsByTask(taskId) {
    const executions = await this.getAllExecutions();
    return Object.values(executions).filter((e) => e.taskId === taskId);
  }

  // ---- Config ----

  async getConfig() {
    if (!this._cache[CONFIG_KEY]) {
      this._cache[CONFIG_KEY] = readJson(CONFIG_KEY, {});
    }
    return this._cache[CONFIG_KEY];
  }

  async setConfig(config) {
    writeJson(CONFIG_KEY, config);
    this._cache[CONFIG_KEY] = config;
  }

  async getConfigValue(key, defaultValue) {
    const config = await this.getConfig();
    return config[key] !== undefined ? config[key] : defaultValue;
  }

  async setConfigValue(key, value) {
    const config = await this.getConfig();
    config[key] = value;
    writeJson(CONFIG_KEY, config);
    this._cache[CONFIG_KEY] = config;
  }

  // ---- Reports ----

  async getAllReports() {
    if (!this._cache[REPORTS_KEY]) {
      this._cache[REPORTS_KEY] = readJson(REPORTS_KEY, {});
    }
    return this._cache[REPORTS_KEY];
  }

  async setReport(reportId, report) {
    const reports = await this.getAllReports();
    reports[reportId] = {
      ...report,
      id: reportId,
      generatedAt: new Date().toISOString(),
    };
    writeJson(REPORTS_KEY, reports);
    this._cache[REPORTS_KEY] = reports;
    return reports[reportId];
  }

  async getReport(reportId) {
    const reports = await this.getAllReports();
    return reports[reportId] || null;
  }

  // ---- Utility ----

  async clear() {
    for (const key of listKeys()) {
      removeKey(key);
    }
    this._cache = {};
  }

  async exportAll() {
    return {
      tasks: await this.getAllTasks(),
      sessions: await this.getAllSessions(),
      executions: await this.getAllExecutions(),
      config: await this.getConfig(),
      reports: await this.getAllReports(),
    };
  }
}