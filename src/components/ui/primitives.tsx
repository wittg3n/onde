import type { ComponentProps, ReactNode } from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Slider as Range, Tooltip, DropdownMenu } from "radix-ui";
import { cn } from "../../lib/utils";

const variants = cva("button", {
  variants: {
    variant: { ghost: "button-ghost", control: "button-control", primary: "button-primary" },
    size: { icon: "button-icon", compact: "button-compact", text: "button-text" }
  },
  defaultVariants: { variant: "ghost", size: "icon" }
});
export function Button({ variant, size, className, ...props }: ComponentProps<"button"> & VariantProps<typeof variants>) {
  return <button type="button" data-slot="button" className={cn(variants({ variant, size }), className)} {...props} />;
}
export function IconButton({ label, children, ...props }: ComponentProps<typeof Button> & { label: string; children: ReactNode }) {
  return <Tooltip.Root><Tooltip.Trigger asChild><Button aria-label={label} {...props}>{children}</Button></Tooltip.Trigger>
    <Tooltip.Portal><Tooltip.Content sideOffset={6} className="tooltip">{label}</Tooltip.Content></Tooltip.Portal>
  </Tooltip.Root>;
}
export function Slider({ label, value, max, change, describe, disabled }: {
  label: string; value: number; max: number; change: (value: number) => void; describe?: string; disabled?: boolean;
}) {
  return <Range.Root className="slider" min={0} max={max} step={1} disabled={disabled} value={[value]} onValueChange={([v]) => change(v)}>
    <Range.Track className="slider-track"><Range.Range className="slider-fill" /></Range.Track>
    <Range.Thumb aria-label={label} aria-valuetext={describe} className="slider-thumb" />
  </Range.Root>;
}
export function Card({ className, ...props }: ComponentProps<"article">) {
  return <article data-slot="card" className={cn("min-w-0", className)} {...props} />;
}
export function Input(props: ComponentProps<"input">) { return <input data-slot="input" {...props} />; }

export function MenuItem({children, ...props}: ComponentProps<typeof DropdownMenu.Item>) {
  return <DropdownMenu.Item className="menu-item" {...props}>{children}</DropdownMenu.Item>;
}
