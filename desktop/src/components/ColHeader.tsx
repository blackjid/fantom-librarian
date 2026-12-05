import { cn } from "@/lib/utils";

/** The 28px strip over every column: a title on the left, a count or meta in mono on the right. */
export function ColHeader({
  title,
  meta,
  className,
  children,
}: {
  title: string;
  meta?: React.ReactNode;
  className?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className={cn("flex h-7 shrink-0 items-center gap-2 border-b px-3", className)}>
      <h2 className="truncate text-xs font-medium">{title}</h2>
      {children}
      {meta !== undefined && (
        <span className="ml-auto shrink-0 font-mono text-[11px] whitespace-nowrap text-muted-foreground">
          {meta}
        </span>
      )}
    </div>
  );
}
