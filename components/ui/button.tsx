import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-[6px] text-[12px] leading-[16px] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#525252] dark:focus-visible:ring-[#B5B5B5] disabled:pointer-events-none disabled:opacity-50 cursor-pointer select-none",
  {
    variants: {
      variant: {
        default:
          "border border-[#DADADA] dark:border-[#363636] bg-[#FFFFFF] dark:bg-[#101010] text-[#080808] dark:text-[#FFFFFF] hover:bg-[#F5F5F5] dark:hover:bg-[#181818]",
        primary:
          "border border-[#080808] dark:border-[#FFFFFF] bg-[#080808] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#080808] hover:bg-[#1A1A1A] dark:hover:bg-[#EAEAEA]",
        destructive:
          "border border-rose-500/40 bg-transparent text-rose-600 dark:text-rose-400 hover:bg-rose-500/10",
        outline:
          "border border-[#DADADA] dark:border-[#363636] bg-transparent hover:bg-[#F5F5F5] dark:hover:bg-[#181818] text-[#080808] dark:text-[#FFFFFF]",
        secondary:
          "border border-[#DADADA] dark:border-[#363636] bg-[#F5F5F5] dark:bg-[#181818] text-[#080808] dark:text-[#FFFFFF] hover:bg-[#EBEBEB] dark:hover:bg-[#222222]",
        ghost:
          "hover:bg-[#F5F5F5] dark:hover:bg-[#181818] text-[#525252] dark:text-[#B5B5B5] hover:text-[#080808] dark:hover:text-[#FFFFFF]",
        link: "text-[#080808] dark:text-[#FFFFFF] underline-offset-4 hover:underline",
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
