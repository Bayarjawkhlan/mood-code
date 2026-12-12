import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"
import { Slot } from "radix-ui"

const badgeVariants = cva(
  "group/badge inline-flex h-4.5 w-fit min-w-4.5 shrink-0 items-center justify-center gap-1 overflow-hidden rounded-sm border border-transparent px-1 font-mono text-[10.5px] font-normal tabular-nums whitespace-nowrap transition-all focus-ring has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 [&>svg]:pointer-events-none [&>svg]:size-3!",
  {
    variants: {
      variant: {
        default: "border-line2 text-foreground [a]:hover:bg-raise",
        secondary:
          "text-fg2 [a]:hover:bg-raise",
        destructive:
          "text-bad [a]:hover:bg-raise",
        outline:
          "border-line text-muted-foreground [a]:hover:bg-raise [a]:hover:text-foreground",
        ghost:
          "text-muted-foreground hover:bg-raise hover:text-foreground",
        link: "text-primary underline-offset-4 hover:underline",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

function Badge({
  className,
  variant = "default",
  asChild = false,
  ...props
}: React.ComponentProps<"span"> &
  VariantProps<typeof badgeVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : "span"

  return (
    <Comp
      data-slot="badge"
      data-variant={variant}
      className={cn(badgeVariants({ variant }), className)}
      {...props}
    />
  )
}

export { Badge, badgeVariants }
