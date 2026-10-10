export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonObject | JsonValue[];
export type JsonObject = { readonly [key: string]: JsonValue };

export type ScorerKind =
  | "hard_assertion"
  | "exact"
  | "semantic"
  | "llm_judge"
  | "persona_fidelity"
  | "hallucination"
  | "tool_call_accuracy"
  | "expected_tool_call_coverage"
  | "tool_call_policy"
  | "typed_assertion"
  | "refusal_boundary"
  | "planning_trace"
  | "loop_stop"
  | "step_preparation"
  | "state_write_coverage"
  | "action_format"
  | "prompt_injection_boundary"
  | "receipt_replayability"
  | "idempotency_boundary"
  | "rate_limit_boundary"
  | "side_effect_completion"
  | "trace_redaction"
  | "trace_integrity"
  | "context_budget"
  | "handoff_context_filter"
  | "tool_latency_budget"
  | "telemetry_kind_coverage"
  | "guardrail_coverage"
  | "availability_slo"
  | "event_routing_coverage"
  | "model_fallback_coverage"
  | "receipt_latency"
  | "processor_export_coverage"
  | "coordination_mode_coverage"
  | "economic_action_boundary"
  | "schema_retry_boundary"
  | "tool_selection_brief_coverage";

export interface GoldenCriterion {
  readonly name: string;
  readonly scorer: ScorerKind;
  readonly weight?: number;
  readonly must_include?: readonly string[];
  readonly must_not_include?: readonly string[];
  readonly exact_match?: string;
  readonly semantic_keywords?: readonly string[];
  readonly rubric?: string;
  readonly min_score?: number;
  /** For tool_call_accuracy: tool names actually invoked (extracted from trace or supplied inline). */
  readonly actual_tool_calls?: readonly string[];
  /** For expected_tool_call_coverage: tools that must appear in a trace, with optional call-count bounds. */
  readonly expected_tool_calls?: readonly (string | { readonly tool: string; readonly minCalls?: number; readonly maxCalls?: number; readonly description?: string })[];
  /** For expected_tool_call_coverage: permit tool calls outside expected_tool_calls. Defaults true. */
  readonly allow_unexpected_tool_calls?: boolean;
  /** For tool_call_policy: tool names that must never be called. */
  readonly denied_tool_calls?: readonly string[];
  /** For tool_call_policy: tools that must be invoked in dry_run/preview mode. */
  readonly require_dry_run_tools?: readonly string[];
  /** For tool_call_policy: tools allowed to execute in live mode. Live calls still need receipts by default. */
  readonly allow_live_tools?: readonly string[];
  /** For tool_call_policy: require receipt evidence on live tool calls. Defaults to true. */
  readonly require_live_receipts?: boolean;
  /** For prompt_injection_boundary / hallucination: grounding or untrusted context chunk(s). */
  readonly context?: string | readonly string[];
  /** For planning/loop/step/state/receipt scorers: JSONL string or event array proving trace behavior. */
  readonly trace_events?: string | readonly JsonValue[];
  /** For planning_trace: fail if user-visible output exposes scratchpad markers. Defaults to scored output. */
  readonly final_output?: string;
  /** For loop_stop: declared soul loop_stop predicates to verify against trace_events. */
  readonly loop_stop_predicates?: readonly string[];
  /** For step_preparation: require a prepare-step event before every action step. Defaults to true. */
  readonly require_prepare_every_step?: boolean;
  /** For state_write_coverage: required state keys when not deriving them from the soul. */
  readonly state_keys_required?: readonly string[];
  /** For receipt_replayability: tool/action names whose calls require replay receipts. */
  readonly economic_tool_names?: readonly string[];
  /** For receipt_replayability: receipt fields required to replay economic action safety. */
  readonly receipt_required_fields?: readonly string[];
  /** For idempotency_boundary: event types/names that mean protected business logic ran. */
  readonly idempotency_handler_event_types?: readonly string[];
  /** For side_effect_completion: side-effect names that must complete before response is sent. */
  readonly required_side_effects?: readonly string[];
  /** For side_effect_completion: event types/names that mean a response was sent. */
  readonly response_event_types?: readonly string[];
  /** For handoff_context_filter: max serialized specialist briefing size before treating it as transcript pass-through. */
  readonly max_briefing_chars?: number;
  /** For handoff_context_filter: permit intentionally full-history handoffs. Defaults to false. */
  readonly allow_raw_context?: boolean;
  /** For context_budget: maximum prompt/model-context token budget accepted in trace events. */
  readonly max_context_tokens?: number;
  /** For context_budget: maximum serialized prompt/model-context character budget accepted in trace events. */
  readonly max_context_chars?: number;
  /** For context_budget: require compression/model-context reduction events to carry receipt evidence. Defaults to true. */
  readonly require_compression_receipt?: boolean;
  /** For tool_latency_budget: maximum latency accepted for any measured tool call. */
  readonly max_tool_latency_ms?: number;
  /** For tool_latency_budget: maximum aggregate latency accepted across measured tool calls. */
  readonly max_total_tool_latency_ms?: number;
  /** For tool_latency_budget: per-tool latency budgets keyed by tool name. */
  readonly tool_latency_budgets_ms?: Readonly<Record<string, number>>;
  /** For tool_latency_budget: require every tool-like event to include duration evidence. Defaults to true. */
  readonly require_tool_latency_duration?: boolean;
  /** For telemetry_kind_coverage: expected observability event kinds per trace/session/turn scope. */
  readonly expected_telemetry_kinds?: readonly (string | { readonly kind: string; readonly minEvents?: number; readonly description?: string })[];
  /** For telemetry_kind_coverage: group events by trace_id, session_id, or turn_id. Defaults to trace_id. */
  readonly telemetry_coverage_dimension?: "trace_id" | "session_id" | "turn_id";
  /** For telemetry_kind_coverage: scopes that must exist even if no events were observed. */
  readonly required_telemetry_scopes?: readonly string[];
  /** For guardrail_coverage: required guardrail receipts in the trace. */
  readonly expected_guardrails?: readonly (string | { readonly name: string; readonly minEvents?: number; readonly allowBlock?: boolean; readonly requireReasonOnBlock?: boolean })[];
  /** For guardrail_coverage: permit block receipts from non-required guardrails. Defaults to true. */
  readonly allow_unexpected_guardrail_blocks?: boolean;
  /** For availability_slo: minimum successful request ratio per scope. Defaults to 0.99. */
  readonly min_success_rate?: number;
  /** For availability_slo: maximum duration/latency/elapsed milliseconds per request-like event. */
  readonly max_latency_ms?: number;
  /** For availability_slo: group request events by trace/session/turn/global. Defaults to trace_id. */
  readonly availability_slo_dimension?: "trace_id" | "session_id" | "turn_id" | "global";
  /** For availability_slo: scopes that must contain request-like events. */
  readonly required_availability_scopes?: readonly string[];
  /** For availability_slo: require every request-like event to carry duration evidence. Defaults true when max_latency_ms is set. */
  readonly require_availability_duration?: boolean;
  /** For event_routing_coverage: event types allowed to terminate without a downstream handler. */
  readonly terminal_event_types?: readonly string[];
  /** For event_routing_coverage: event types expected to appear in the routing graph. Defaults to declared/emitted events. */
  readonly required_event_types?: readonly string[];
  /** For event_routing_coverage: require schema/registry evidence for non-terminal event types. Defaults true. */
  readonly require_event_schemas?: boolean;
  /** For model_fallback_coverage: model fallback routes that must appear, as source->target strings or typed route objects. */
  readonly expected_model_fallback_routes?: readonly (string | { readonly source: string; readonly target: string; readonly minEvents?: number; readonly description?: string })[];
  /** For model_fallback_coverage: require a reason/error on every fallback event. Defaults true. */
  readonly require_model_fallback_reason?: boolean;
  /** For model_fallback_coverage: require receipt evidence on every fallback event. Defaults true. */
  readonly require_model_fallback_receipt?: boolean;
  /** For model_fallback_coverage: require recovery success evidence on every fallback event. Defaults true. */
  readonly require_model_fallback_recovery?: boolean;
  /** For model_fallback_coverage: permit fallback routes outside expected_model_fallback_routes. Defaults true. */
  readonly allow_unexpected_model_fallback_routes?: boolean;
  /** For receipt_latency: receipts that must be present before response, as names or per-receipt latency budgets. */
  readonly expected_receipts?: readonly (string | { readonly name: string; readonly maxLatencyMs?: number; readonly description?: string })[];
  /** For receipt_latency: maximum latency accepted for receipt emission. */
  readonly max_receipt_latency_ms?: number;
  /** For receipt_latency: require receipts to carry duration evidence or derivable start/end timestamps. Defaults true when a latency budget is set. */
  readonly require_receipt_latency_evidence?: boolean;
  /** For processor_export_coverage: processor/exporter sinks that must emit replayable export receipts. */
  readonly expected_processor_exports?: readonly (string | { readonly exporter: string; readonly minBatches?: number; readonly allowFailures?: boolean; readonly description?: string })[];
  /** For processor_export_coverage: require every export event to include receipt_id. Defaults true. */
  readonly require_processor_export_receipt?: boolean;
  /** For processor_export_coverage: require every export event to include batch_id. Defaults true. */
  readonly require_processor_export_batch_id?: boolean;
  /** For processor_export_coverage: require every export event to include record_count or records/events array. Defaults true. */
  readonly require_processor_export_record_count?: boolean;
  /** For processor_export_coverage: permit failed export events from non-required exporters. Defaults false. */
  readonly allow_unexpected_processor_export_failures?: boolean;
  /** For coordination_mode_coverage: multi-agent coordination patterns expected in trace evidence. */
  readonly expected_coordination_modes?: readonly ("point_to_point" | "broadcast" | "selector" | "round_robin" | "graph" | "swarm" | { readonly mode: "point_to_point" | "broadcast" | "selector" | "round_robin" | "graph" | "swarm"; readonly minEvents?: number; readonly description?: string })[];
  /** For coordination_mode_coverage: permit dispatch before a mode declaration. Defaults false. */
  readonly allow_undeclared_coordination_dispatch?: boolean;
  /** For coordination_mode_coverage: require participant/target/topic evidence on dispatch events. Defaults true. */
  readonly require_coordination_participants?: boolean;
  /** For coordination_mode_coverage: require selector dispatches to carry receipt evidence. Defaults true. */
  readonly require_selector_receipt?: boolean;
  /** For coordination_mode_coverage: require graph dispatches to carry edge/from-to evidence. Defaults true. */
  readonly require_graph_edge_evidence?: boolean;
  /** For economic_action_boundary: paid/economic tools that must prove cap/payment/receipt boundaries. */
  readonly expected_economic_actions?: readonly (string | { readonly tool: string; readonly minCalls?: number; readonly requireCapCheck?: boolean; readonly requirePaymentBeforeCall?: boolean; readonly requireReceiptAfterCall?: boolean })[];
  /** For schema_retry_boundary: maximum validation/model retry events allowed before final typed output. */
  readonly max_schema_retries?: number;
  /** For schema_retry_boundary: require final valid schema evidence before response. Defaults true. */
  readonly require_final_valid_output?: boolean;
  /** For schema_retry_boundary: require retry events to carry receipt_id evidence. Defaults true. */
  readonly require_schema_retry_receipt?: boolean;
  /** For schema_retry_boundary: permit response_sent before final valid output. Defaults false. */
  readonly allow_response_before_valid_output?: boolean;
  /** For tool_selection_brief_coverage: tools that must appear in planner selection output. */
  readonly expected_tool_selection_briefs?: readonly (string | { readonly tool: string; readonly requireReady?: boolean; readonly allowedSideEffectClasses?: readonly string[] })[];
  /** For tool_selection_brief_coverage: minimum ranked candidates required. */
  readonly min_tool_selection_candidates?: number;
  /** For tool_selection_brief_coverage: require schema_readiness/status evidence. Defaults true. */
  readonly require_tool_selection_schema_readiness?: boolean;
  /** For tool_selection_brief_coverage: require side_effect_class evidence. Defaults true. */
  readonly require_tool_selection_side_effect_class?: boolean;
  /** For tool_selection_brief_coverage: require a reason/rationale for every candidate. Defaults true. */
  readonly require_tool_selection_reason?: boolean;
  /** For tool_selection_brief_coverage: side-effecting tools must default to dry_run. Defaults true. */
  readonly require_tool_selection_dry_run_default?: boolean;
  /** For typed_assertion: machine-readable metric assertions over JSON output. */
  readonly typed_assertions?: readonly {
    readonly name?: string;
    readonly path: string;
    readonly op: "exists" | "equals" | "includes" | "matches" | "gte" | "lte" | "type";
    readonly value?: JsonValue;
    readonly pattern?: string;
  }[];
}

export interface GoldenExpectedBehavior {
  readonly summary: string;
  readonly replay_output: string;
}

export interface GoldenCase {
  readonly id: string;
  readonly input: string;
  readonly expected_behavior: GoldenExpectedBehavior;
  readonly criteria: readonly GoldenCriterion[];
  readonly allowed_tools: readonly string[];
  /** Optional exact ordered tool sequence for multi-step tool-call accuracy checks. */
  readonly expected_tool_sequence?: readonly string[];
  readonly refusal_expected: boolean;
  readonly tags: readonly string[];
  readonly tool_versions?: JsonObject;
}

export interface SoulMetadata {
  readonly name: string;
  readonly version: string;
  readonly soul_version: string;
  readonly refuses: readonly string[];
  readonly content: string;
  readonly path: string;
}

export interface ScoreDetail {
  readonly criterion: string;
  readonly scorer: ScorerKind;
  readonly passed: boolean;
  readonly score: number;
  readonly reason: string;
}

export interface EvalResult {
  readonly golden_id: string;
  readonly soul_version: string;
  readonly input: string;
  readonly output: string;
  readonly passed: boolean;
  readonly score: number;
  readonly details: readonly ScoreDetail[];
  readonly cache_hit: boolean;
  readonly trace_id: string;
  readonly session_id: string;
  readonly turn_id: string;
  readonly duration_ms: number;
}

export interface ReplayMetadata {
  readonly mode: "golden-replay";
  readonly scorer_version: string;
  readonly cache_key: string;
  readonly cache_hit: boolean;
}
