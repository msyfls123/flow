import { VarsInput } from './VarsInput';

const labelClass = 'mb-1 block text-[11px] font-medium text-muted-foreground';

/**
 * Side-by-side destination key and optional JSONata selector used by both
 * instant steps and invoke actions.
 */
export function AssignmentFields({
  assignTo,
  valueFrom,
  onAssignToChange,
  onValueFromChange,
  assignLabel = '输出写入 vars',
  assignPlaceholder = '默认 vars.<nodeId>',
  valueLabel = '取值表达式（可选）',
  valuePlaceholder = 'output.file 或 {{ vars.abc.efg }}',
  valueHint,
  showValueFrom = true,
}: {
  assignTo: string;
  valueFrom: string;
  onAssignToChange: (value: string) => void;
  onValueFromChange: (value: string) => void;
  assignLabel?: string;
  assignPlaceholder?: string;
  valueLabel?: string;
  valuePlaceholder?: string;
  valueHint?: string;
  showValueFrom?: boolean;
}) {
  return (
    <div className={showValueFrom ? 'grid grid-cols-2 gap-2' : 'space-y-2'}>
      <div>
        <div className={labelClass}>{assignLabel}</div>
        <VarsInput
          mode="key"
          value={assignTo}
          onChange={onAssignToChange}
          placeholder={assignPlaceholder}
          ariaLabel={assignLabel}
        />
      </div>
      {showValueFrom && (
        <div>
          <div className={labelClass}>{valueLabel}</div>
          <VarsInput
            mode="expression"
            value={valueFrom}
            onChange={onValueFromChange}
            placeholder={valuePlaceholder}
            ariaLabel={valueLabel}
          />
        </div>
      )}
      {valueHint && showValueFrom && (
        <p className="col-span-2 text-[10px] text-muted-foreground">{valueHint}</p>
      )}
    </div>
  );
}
