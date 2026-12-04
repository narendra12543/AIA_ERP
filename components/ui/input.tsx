import * as React from "react";
import { cn } from "@/lib/utils";

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {}

const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, type, ...props }, ref) => {
    return (
      <input
        type={type}
        className={cn(
          "flex h-[38px] md:h-[32px] w-full rounded-[6px] border border-[#D4D4D8] dark:border-[#38383D] bg-[#FFFFFF] dark:bg-[#101012] px-2.5 py-1.5 text-[16px] leading-[22px] md:text-[13px] md:leading-[18px] font-normal text-[#18181B] dark:text-[#E4E4E7] placeholder:text-[#71717A] transition-colors duration-150 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#71717A] focus-visible:border-[#71717A] disabled:cursor-not-allowed disabled:opacity-50",
          className
        )}
        ref={ref}
        {...props}
      />
    );
  }
);
Input.displayName = "Input";

export { Input };
