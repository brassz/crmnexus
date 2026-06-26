export type AutomationNodeType = 'message' | 'input' | 'menu' | 'handoff' | 'end';

export interface AutomationFlow {
  startNode: string;
  nodes: Record<string, AutomationFlowNode>;
}

export type AutomationFlowNode =
  | { type: 'message'; text: string; next: string }
  | { type: 'input'; variable: string; next: string }
  | { type: 'menu'; variable: string; options: Record<string, string>; invalidNode: string }
  | { type: 'handoff'; text: string }
  | { type: 'end' };

export interface AutomationSession {
  id: string;
  tenant_id: string;
  automation_id: string;
  conversation_id: string;
  current_node: string;
  variables: Record<string, string>;
  status: 'active' | 'completed' | 'handed_off';
}
