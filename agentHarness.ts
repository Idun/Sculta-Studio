/**
 * Flue-inspired lightweight Agent Harness for Sculta Studio.
 * Separates execution governance (checkpoints, turn budget, tool guardrails,
 * self-recovery hints, and structured run summaries) from LLM provider calls.
 */

export interface HarnessToolMeta {
  name: string;
  stage: "evaluating" | "inspecting" | "exporting";
  statusText: string;
  mutatesScene: boolean;
}

export const HARNESS_TOOL_REGISTRY: Record<string, HarnessToolMeta> = {
  eval: {
    name: "eval",
    stage: "evaluating",
    statusText: "正在生成并校验 3D 几何体...",
    mutatesScene: true,
  },
  inspect: {
    name: "inspect",
    stage: "inspecting",
    statusText: "正在检查拓扑特征与装配间隙...",
    mutatesScene: false,
  },
  tx: {
    name: "tx",
    stage: "exporting",
    statusText: "正在执行场景事务...",
    mutatesScene: true,
  },
  set_animation: {
    name: "set_animation",
    stage: "exporting",
    statusText: "正在配置场景动画时间轴...",
    mutatesScene: true,
  },
  export_scene: {
    name: "export_scene",
    stage: "exporting",
    statusText: "正在验证导出结果...",
    mutatesScene: false,
  },
  bob_eval: {
    name: "bob_eval",
    stage: "evaluating",
    statusText: "正在使用 Bob 引擎求值并校验几何体...",
    mutatesScene: true,
  },
  bob_render: {
    name: "bob_render",
    stage: "exporting",
    statusText: "正在使用 Bob CPU 路径追踪渲染...",
    mutatesScene: false,
  },
  bob_inspect: {
    name: "bob_inspect",
    stage: "inspecting",
    statusText: "正在检查 Bob 零件拓扑与网格...",
    mutatesScene: false,
  },
  bob_spec: {
    name: "bob_spec",
    stage: "inspecting",
    statusText: "正在查阅 Bob-Pipe 语言规范...",
    mutatesScene: false,
  },
  bob_export: {
    name: "bob_export",
    stage: "exporting",
    statusText: "正在导出 Bob 模型文件...",
    mutatesScene: false,
  },
  bob_reset: {
    name: "bob_reset",
    stage: "exporting",
    statusText: "正在重置 Bob 场景...",
    mutatesScene: true,
  },
};

export interface AgentCheckpointSnapshot<TAnimation = unknown> {
  id: string;
  sessionId: string;
  code: string;
  unit: string;
  animation: TAnimation | null;
  createdAt: number;
}

export interface AgentHarnessSummary {
  runId: string;
  turnsUsed: number;
  maxTurns: number;
  evalAttempts: number;
  toolCalls: number;
  autoRecovered: boolean;
  checkpointId?: string;
  sceneUpdated: boolean;
  aborted: boolean;
  activeSkills: string[];
  elapsedMs: number;
}

export interface AgentTurnHarnessOptions<TAnimation = unknown> {
  sessionId: string;
  maxTurns?: number;
  activeSkills: string[];
  initialState: {
    code: string;
    unit: string;
    animation: TAnimation | null;
  };
}

function makeRunId(): string {
  return `run_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function getHarnessToolMeta(toolName: string): HarnessToolMeta {
  return (
    HARNESS_TOOL_REGISTRY[toolName] || {
      name: toolName,
      stage: "exporting",
      statusText: `正在调用 ${toolName}...`,
      mutatesScene: false,
    }
  );
}

export class AgentTurnHarness<TAnimation = unknown> {
  readonly runId: string;
  readonly maxTurns: number;
  readonly activeSkills: string[];
  readonly startedAt: number;
  readonly checkpoint: AgentCheckpointSnapshot<TAnimation>;

  private turnsUsed = 0;
  private toolCalls = 0;
  private evalAttempts = 0;
  private hadEvalFailure = false;
  private evalSucceededAfterFailure = false;
  private consecutiveFailures = 0;
  private sceneUpdated = false;
  private checkpointUsed = false;

  constructor(options: AgentTurnHarnessOptions<TAnimation>) {
    this.runId = makeRunId();
    this.maxTurns = Math.max(1, options.maxTurns ?? 7);
    this.activeSkills = [...options.activeSkills];
    this.startedAt = Date.now();
    this.checkpoint = {
      id: `ckpt_${this.runId}`,
      sessionId: options.sessionId,
      code: options.initialState.code,
      unit: options.initialState.unit,
      animation: options.initialState.animation,
      createdAt: this.startedAt,
    };
  }

  enterTurn(turnIndexZeroBased: number): {
    turn: number;
    maxTurns: number;
    isFinalTurn: boolean;
  } {
    this.turnsUsed = Math.max(this.turnsUsed, turnIndexZeroBased + 1);
    return {
      turn: this.turnsUsed,
      maxTurns: this.maxTurns,
      isFinalTurn: this.turnsUsed >= this.maxTurns,
    };
  }

  recordToolResult(
    toolName: string,
    ok: boolean,
    mutatedScene: boolean
  ): { harnessHint?: string } {
    this.toolCalls += 1;
    if (toolName === "eval") {
      this.evalAttempts += 1;
      if (!ok) {
        this.hadEvalFailure = true;
        this.consecutiveFailures += 1;
      } else {
        if (this.hadEvalFailure) {
          this.evalSucceededAfterFailure = true;
        }
        this.consecutiveFailures = 0;
      }
    } else if (!ok) {
      this.consecutiveFailures += 1;
    } else {
      this.consecutiveFailures = 0;
    }

    if (mutatedScene) {
      this.sceneUpdated = true;
      this.checkpointUsed = true;
    }

    if (!ok && this.consecutiveFailures >= 2) {
      return {
        harnessHint:
          "连续工具调用失败。建议先缩小修改范围、检查 Sculta-Pipe 语法或调用 inspect() 确认当前零件与坐标状态后再重试。",
      };
    }

    if (toolName === "eval" && !ok && this.turnsUsed >= this.maxTurns - 1) {
      return {
        harnessHint:
          "已接近本轮最大执行轮次限制，请直接说明具体失败原因与建议，不要继续无效重试。",
      };
    }

    return {};
  }

  buildSummary(aborted = false): AgentHarnessSummary {
    return {
      runId: this.runId,
      turnsUsed: this.turnsUsed,
      maxTurns: this.maxTurns,
      evalAttempts: this.evalAttempts,
      toolCalls: this.toolCalls,
      autoRecovered: this.evalSucceededAfterFailure,
      ...(this.checkpointUsed ? { checkpointId: this.checkpoint.id } : {}),
      sceneUpdated: this.sceneUpdated,
      aborted,
      activeSkills: this.activeSkills,
      elapsedMs: Date.now() - this.startedAt,
    };
  }
}

export class HarnessCheckpointStore<TAnimation = unknown> {
  private readonly maxPerSession: number;
  private readonly map = new Map<string, AgentCheckpointSnapshot<TAnimation>>();

  constructor(maxEntries = 48) {
    this.maxPerSession = maxEntries;
  }

  save(snapshot: AgentCheckpointSnapshot<TAnimation>) {
    if (this.map.size >= this.maxPerSession) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey) this.map.delete(oldestKey);
    }
    this.map.set(snapshot.id, snapshot);
  }

  get(checkpointId: string, sessionId: string): AgentCheckpointSnapshot<TAnimation> | null {
    const found = this.map.get(checkpointId);
    if (!found || found.sessionId !== sessionId) return null;
    return found;
  }

  remove(checkpointId: string) {
    this.map.delete(checkpointId);
  }
}
