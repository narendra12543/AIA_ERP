import * as React from "react";
import { cn } from "@/lib/utils";

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {}

const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, type, ...props }, ref) => {
    return (
      <input
        type={type}
        className={cn(
          "flex h-[38px] md:h-[32px] w-full rounded-[6px] border border-[#DADADA] dark:border-[#363636] bg-[#FFFFFF] dark:bg-[#080808] px-2.5 py-1.5 text-[16px] leading-[22px] md:text-[13px] md:leading-[18px] font-normal text-[#080808] dark:text-[#FFFFFF] placeholder:text-[#525252] dark:placeholder:text-[#B5B5B5] transition-colors duration-150 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#525252] focus-visible:border-[#525252] dark:focus-visible:ring-[#B5B5B5] dark:focus-visible:border-[#B5B5B5] disabled:cursor-not-allowed disabled:opacity-50",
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
