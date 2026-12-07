import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center rounded-[5px] border px-2 py-0.5 text-[11px] leading-[16px] font-medium transition-colors",
  {
    variants: {
      variant: {
        default: "border-[#DADADA] dark:border-[#363636] bg-[#F5F5F5] dark:bg-[#181818] text-[#080808] dark:text-[#FFFFFF]",
        success: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
        info: "border-[#DADADA] dark:border-[#363636] bg-[#F5F5F5] dark:bg-[#181818] text-[#525252] dark:text-[#B5B5B5]",
        destructive: "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-400",
        secondary: "border-[#DADADA] dark:border-[#363636] bg-[#F5F5F5] dark:bg-[#181818] text-[#525252] dark:text-[#B5B5B5]",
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
