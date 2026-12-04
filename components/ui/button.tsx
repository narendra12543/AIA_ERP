import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-[6px] text-[12px] leading-[16px] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#71717A] disabled:pointer-events-none disabled:opacity-50 cursor-pointer select-none",
  {
    variants: {
      variant: {
        default:
          "border border-[#D4D4D8] dark:border-[#38383D] bg-[#F4F4F5] dark:bg-[#202023] text-[#18181B] dark:text-[#E4E4E7] hover:bg-[#EDEDF0] dark:hover:bg-[#27272A]",
        primary:
          "border border-[#D4D4D8] dark:border-[#38383D] bg-[#F4F4F5] dark:bg-[#202023] text-[#18181B] dark:text-[#E4E4E7] hover:bg-[#EDEDF0] dark:hover:bg-[#27272A]",
        destructive:
          "border border-rose-500/40 bg-transparent text-rose-600 dark:text-rose-400 hover:bg-rose-500/10",
        outline:
          "border border-[#D4D4D8] dark:border-[#38383D] bg-transparent hover:bg-[#EDEDF0] dark:hover:bg-[#27272A] text-[#18181B] dark:text-[#E4E4E7]",
        secondary:
          "border border-[#E4E4E7] dark:border-[#303036] bg-[#F4F4F5] dark:bg-[#202023] text-[#18181B] dark:text-[#E4E4E7] hover:bg-[#EDEDF0] dark:hover:bg-[#27272A]",
        ghost:
          "hover:bg-[#EDEDF0] dark:hover:bg-[#27272A] text-[#52525B] dark:text-[#A1A1AA] hover:text-[#18181B] dark:hover:text-[#E4E4E7]",
        link: "text-[#18181B] dark:text-[#E4E4E7] underline-offset-4 hover:underline",
      },
      size: {
        default: "h-[32px] px-3 py-1.5",
        sm: "h-[30px] rounded-[6px] px-2.5 text-[12px] leading-[16px]",
        lg: "h-[36px] rounded-[6px] px-4 text-[13px] leading-[18px]",
        icon: "h-[32px] w-[32px]",
        "icon-sm": "h-[30px] w-[30px]",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, ...props }, ref) => {
    return (
      <button
        className={cn(buttonVariants({ variant, size, className }))}
        ref={ref}
        {...props}
      />
    );
  }
);
Button.displayName = "Button";

export { Button, buttonVariants };
