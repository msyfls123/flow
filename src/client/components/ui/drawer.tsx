import * as React from "react"
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog"
import { X } from "lucide-react"
import { cn } from "cn"

function Drawer({ ...props }: DialogPrimitive.Root.Props) {
  return <DialogPrimitive.Root data-slot="drawer" {...props} />
}

function DrawerTrigger({ ...props }: DialogPrimitive.Trigger.Props) {
  return <DialogPrimitive.Trigger data-slot="drawer-trigger" {...props} />
}

function DrawerContent({
  className,
  children,
  side = "right",
  backdrop = true,
  keepMounted = false,
  ...props
}: DialogPrimitive.Popup.Props & {
  side?: "right" | "bottom"
  backdrop?: boolean
  keepMounted?: boolean
}) {
  return (
    <DialogPrimitive.Portal keepMounted={keepMounted}>
      {backdrop && (
        <DialogPrimitive.Backdrop className="fixed inset-x-0 top-[var(--app-top,0px)] z-50 h-[var(--app-height,100dvh)] bg-black/40 data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0" />
      )}
      <DialogPrimitive.Viewport
        className={cn(
          "pointer-events-none fixed inset-x-0 top-[var(--app-top,0px)] z-50 flex h-[var(--app-height,100dvh)]",
          side === "right" ? "justify-end" : "items-end justify-center",
        )}
      >
        <DialogPrimitive.Popup
          data-slot="drawer-content"
          className={cn(
            "pointer-events-auto flex flex-col overflow-hidden bg-background text-foreground shadow-xl outline-none data-open:animate-in data-closed:animate-out",
            side === "right"
              ? "h-full w-full max-w-md border-l data-open:slide-in-from-right data-closed:slide-out-to-right"
              : "max-h-[var(--app-quarter,25vh)] w-full rounded-t-xl border-t pb-[env(safe-area-inset-bottom)] data-open:slide-in-from-bottom data-closed:slide-out-to-bottom",
            className,
          )}
          {...props}
        >
          {children}
        </DialogPrimitive.Popup>
      </DialogPrimitive.Viewport>
    </DialogPrimitive.Portal>
  )
}

function DrawerHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="drawer-header"
      className={cn("flex items-center justify-between gap-2 border-b px-4 py-3", className)}
      {...props}
    />
  )
}

function DrawerTitle({ className, ...props }: DialogPrimitive.Title.Props) {
  return (
    <DialogPrimitive.Title
      data-slot="drawer-title"
      className={cn("text-sm font-semibold", className)}
      {...props}
    />
  )
}

function DrawerDescription({
  className,
  ...props
}: DialogPrimitive.Description.Props) {
  return (
    <DialogPrimitive.Description
      data-slot="drawer-description"
      className={cn("text-[11px] text-muted-foreground", className)}
      {...props}
    />
  )
}

function DrawerClose({ className, ...props }: DialogPrimitive.Close.Props) {
  return (
    <DialogPrimitive.Close
      data-slot="drawer-close"
      className={cn(
        "rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground",
        className,
      )}
      {...props}
    >
      {props.children ?? <X className="size-4" />}
    </DialogPrimitive.Close>
  )
}

export {
  Drawer,
  DrawerTrigger,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
  DrawerDescription,
  DrawerClose,
}
