import type { ReactElement, ReactNode } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { Popover } from "radix-ui";
import { cn } from "../../lib/utils";

// Animation adapted from Great UI AnimatedSelect by Saurabh Sharma (MIT).
// https://great-ui.com / https://github.com/Saurabh-2607/GreatUI
// Radix owns positioning, focus, Escape and outside-click dismissal.
export function AnimatedPopover({ open, onOpenChange, trigger, label, className, children }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  trigger: ReactElement;
  label: string;
  className?: string;
  children: ReactNode;
}) {
  const reduce = useReducedMotion();
  return (
    <Popover.Root open={open} onOpenChange={onOpenChange}>
      <Popover.Trigger asChild>{trigger}</Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          aria-label={label}
          align="end"
          side="bottom"
          sideOffset={10}
          collisionPadding={10}
          className={cn("animated-popover", className)}
        >
          <motion.div
            className="animated-popover-surface"
            initial={reduce ? false : { opacity: 0, scaleY: 0.78, y: -5 }}
            animate={{ opacity: 1, scaleY: 1, y: 0 }}
            transition={reduce ? { duration: 0 } : { type: "spring", stiffness: 220, damping: 28 }}
          >
            {children}
          </motion.div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

export function AnimatedPopoverItem({ children, index = 0, className }: {
  children: ReactNode;
  index?: number;
  className?: string;
}) {
  const reduce = useReducedMotion();
  return (
    <motion.div
      className={className}
      initial={reduce ? false : { opacity: 0, y: -12, scale: 0.94 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={reduce ? { duration: 0 } : {
        type: "spring", stiffness: 220, damping: 26,
        delay: Math.min(index, 6) * 0.045,
      }}
    >
      {children}
    </motion.div>
  );
}
