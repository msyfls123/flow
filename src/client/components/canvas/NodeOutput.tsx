import { getPath } from '@/common/expression';
import { isFileRef, type FlowNode } from '@/common/model';
import { useEditorSelector } from '@/client/stores';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/client/components/ui/accordion';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/client/components/ui/table';

interface OutputRow {
  path: string;
  type: string;
  description?: string;
}

const FILE_REF_ROWS: OutputRow[] = [
  { path: 'kind', type: "'file'", description: 'FileRef 标记' },
  { path: 'key', type: 'string', description: 'R2 key（可空）' },
  { path: 'filename', type: 'string' },
  { path: 'mime', type: 'string' },
  { path: 'size', type: 'number', description: '字节数' },
  { path: 'url', type: 'string', description: '公共访问地址（可空）' },
];

const STATIC_OUTPUTS: Record<string, OutputRow[]> = {
  'ai.complete': [
    { path: 'text', type: 'string', description: '生成文本' },
    { path: 'model', type: 'string', description: '模型 ID' },
    { path: 'usage', type: 'object', description: 'token 用量' },
  ],
  'ai.classify': [
    { path: 'label', type: 'string', description: '分类结果' },
    { path: 'score', type: 'number', description: '置信度' },
    { path: 'model', type: 'string' },
    { path: 'raw', type: 'string', description: '模型原始输出' },
  ],
  'r2.putObject': FILE_REF_ROWS,
  'r2.getObject': [
    { path: 'key', type: 'string', description: 'R2 key' },
    { path: 'filename', type: 'string' },
    { path: 'mime', type: 'string' },
    { path: 'size', type: 'number' },
    { path: 'url', type: 'string' },
    { path: 'file', type: 'FileRef', description: '文件引用' },
    { path: 'body?', type: 'string', description: '文本内容' },
    { path: 'json?', type: 'json', description: 'JSON 内容' },
  ],
  'email.send': [
    { path: 'ok', type: 'boolean' },
    { path: 'to', type: 'string' },
    { path: 'from', type: 'string' },
    { path: 'redirectedFrom?', type: 'string' },
    { path: 'messageId?', type: 'string' },
  ],
  'http.request': [
    { path: 'ok', type: 'boolean' },
    { path: 'status', type: 'number' },
    { path: 'statusText', type: 'string' },
    { path: 'headers', type: 'object' },
    { path: 'body?', type: 'json', description: '文本/JSON 响应' },
    { path: 'file?', type: 'FileRef', description: '二进制响应' },
    { path: 'location?', type: 'string' },
  ],
};

function staticRows(
  type: string,
  config: Record<string, unknown>,
): OutputRow[] {
  const rows = STATIC_OUTPUTS[type];
  if (!rows) return [{ path: '', type: 'any', description: '动作输出' }];
  if (type === 'http.request' && config.persist === true) {
    const keyRow: OutputRow = {
      path: 'key',
      type: 'string',
      description: '落盘后的 R2 key',
    };
    const index = rows.findIndex((row) => row.path === 'file?');
    return index < 0
      ? [...rows, keyRow]
      : [...rows.slice(0, index), keyRow, ...rows.slice(index)];
  }
  return rows;
}

function typeOf(value: unknown): string {
  if (isFileRef(value)) return 'FileRef';
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

function flatten(
  value: unknown,
  prefix: string,
  depth: number,
  rows: OutputRow[],
): void {
  if (depth >= 2 || value === null || typeof value !== 'object') {
    rows.push({ path: prefix, type: typeOf(value) });
    return;
  }
  if (Array.isArray(value)) {
    rows.push({ path: prefix, type: 'array' });
    if (value.length > 0) {
      flatten(value[0], `${prefix}[]`, depth + 1, rows);
    }
    return;
  }
  if (isFileRef(value)) {
    rows.push({ path: prefix, type: 'FileRef' });
    return;
  }
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    flatten(item, `${prefix}.${key}`, depth + 1, rows);
  }
}

function outputRows(
  node: FlowNode,
  runtimeVars: Record<string, unknown>,
): { rows: OutputRow[]; note?: string } {
  const execution = node.data.execution;
  if (!execution) return { rows: [] };

  if (execution.kind === 'invoke') {
    const destination = execution.invoke.assignTo?.trim() || node.id;
    const runtime = getPath(runtimeVars, destination);
    if (runtime !== undefined) {
      const rows: OutputRow[] = [];
      flatten(runtime, 'output', 0, rows);
      return {
        rows,
        note: execution.invoke.valueFrom?.trim()
          ? `已配置取值表达式，实际写入 ${execution.invoke.valueFrom} 的结果。`
          : undefined,
      };
    }
    const shape = staticRows(
      execution.invoke.type,
      execution.invoke.config ?? {},
    );
    return {
      rows: shape.map((row) => ({
        ...row,
        path: row.path ? `output.${row.path}` : 'output',
      })),
      note: execution.invoke.valueFrom?.trim()
        ? `已配置取值表达式，实际写入 ${execution.invoke.valueFrom} 的结果。`
        : undefined,
    };
  }

  if (execution.kind === 'instant') {
    const rows = (execution.steps ?? []).map((step) => ({
      path: `vars.${step.assignTo?.trim() || step.id}`,
      type: typeOf(step.config?.value ?? ''),
      description: step.type,
    }));
    return { rows };
  }

  if (execution.kind === 'wait' && execution.wait.kind !== 'delay') {
    const rows = execution.wait.events
      .filter((event) => event.assignTo?.trim())
      .map((event) => ({
        path: `vars.${event.assignTo}`,
        type: 'event',
        description: `${event.name} 事件载荷`,
      }));
    return { rows };
  }

  return { rows: [] };
}

/** Collapsible reference for the variables a node writes. */
export function NodeOutputSection({ node }: { node: FlowNode }) {
  const lastRun = useEditorSelector((snapshot) => snapshot.context.lastRun);
  const { rows, note } = outputRows(node, lastRun?.vars ?? {});
  if (rows.length === 0) return null;
  const skipped = Boolean(node.data.ui?.skip);

  return (
    <Accordion>
      <AccordionItem value="output">
        <AccordionTrigger>输出结构</AccordionTrigger>
        <AccordionContent>
          {skipped && (
            <p className="mb-1 text-[10px] text-amber-600">
              该节点已跳过，运行时不写入这些变量。
            </p>
          )}
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>路径</TableHead>
                <TableHead>类型</TableHead>
                <TableHead>说明</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row, index) => (
                <TableRow key={`${row.path}:${index}`}>
                  <TableCell className="font-mono text-[10px]">
                    {row.path}
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {row.type}
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {row.description ?? '—'}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {note && (
            <p className="mt-1 text-[10px] text-muted-foreground">{note}</p>
          )}
        </AccordionContent>
      </AccordionItem>
    </Accordion>
  );
}
