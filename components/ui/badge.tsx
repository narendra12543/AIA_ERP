import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center rounded-[5px] border px-2 py-0.5 text-[11px] leading-[16px] font-medium transition-colors",
  {
    variants: {
      variant: {
        default: "border-[#D4D4D8] dark:border-[#38383D] bg-[#F4F4F5] dark:bg-[#202023] text-[#18181B] dark:text-[#E4E4E7]",
        success: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
        info: "border-[#D4D4D8] dark:border-[#38383D] bg-[#F4F4F5] dark:bg-[#202023] text-[#52525B] dark:text-[#A1A1AA]",
        destructive: "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-400",
        secondary: "border-[#E4E4E7] dark:border-[#303036] bg-[#F4F4F5] dark:bg-[#202023] text-[#52525B] dark:text-[#A1A1AA]",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, ...props }: BadgeProps) {
  return <div className={cn(badgeVariants({ variant }), className)} {...props} />;
}

export { Badge, badgeVariants };
