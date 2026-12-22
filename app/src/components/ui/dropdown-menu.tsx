"use client"

/** Dropdown menu (base-ui Menu) bound to tokens: popup face `bg-surface` +
 * `ring-line`, text `text-ink`, destructive items `text-danger`. The popup is
 * portalled and sits at z-50, above the sticky table header (z-[5]) and clear
 * of the overflow-x table wrapper. No `dark:` overrides. */

import * as React from "react"
import { Menu as MenuPrimitive } from "@base-ui/react/menu"
import { cn } from "cn"

const CLASE_ITEM =
  "flex min-h-11 cursor-pointer data-disabled:cursor-not-allowed data-disabled:opacity-50 w-full items-center gap-2 rounded-md px-3 py-2 text-sm text-ink outline-none select-none data-highlighted:bg-surface-muted hover:bg-surface-muted focus-visible:bg-surface-muted focus-visible:ring-2 focus-visible:ring-link/50"
const CLASE_ITEM_DESTRUCTIVO =
  "text-danger data-highlighted:bg-danger/10 hover:bg-danger/10 focus-visible:bg-danger/10"

function DropdownMenu({ ...props }: MenuPrimitive.Root.Props) {
  return <MenuPrimitive.Root data-slot="dropdown-menu" {...props} />
}

function DropdownMenuTrigger({ ...props }: MenuPrimitive.Trigger.Props) {
  return <MenuPrimitive.Trigger data-slot="dropdown-menu-trigger" {...props} />
}

function DropdownMenuContent({
  className,
  align = "end",
  sideOffset = 4,
  children,
  ...props
}: MenuPrimitive.Popup.Props &
  Pick<MenuPrimitive.Positioner.Props, "align" | "sideOffset">) {
  return (
    <MenuPrimitive.Portal>
      <MenuPrimitive.Positioner
        align={align}
        sideOffset={sideOffset}
        className="z-50"
      >
        <MenuPrimitive.Popup
          data-slot="dropdown-menu-content"
          className={cn(
            "min-w-44 rounded-lg bg-surface p-1 text-sm text-ink shadow-md ring-1 ring-line outline-none focus-visible:ring-3 focus-visible:ring-link/50",
            className
          )}
          {...props}
        >
          {children}
        </MenuPrimitive.Popup>
      </MenuPrimitive.Positioner>
    </MenuPrimitive.Portal>
  )
}

function DropdownMenuItem({
  className,
  variant = "default",
  ...props
}: MenuPrimitive.Item.Props & { variant?: "default" | "destructive" }) {
  return (
    <MenuPrimitive.Item
      data-slot="dropdown-menu-item"
      className={cn(
        CLASE_ITEM,
        variant === "destructive" && CLASE_ITEM_DESTRUCTIVO,
        className
      )}
      {...props}
    />
  )
}

function DropdownMenuLinkItem({
  className,
  ...props
}: MenuPrimitive.LinkItem.Props) {
  return (
    <MenuPrimitive.LinkItem
      data-slot="dropdown-menu-link-item"
      className={cn(CLASE_ITEM, className)}
      {...props}
    />
  )
}

function DropdownMenuSeparator({
  className,
  ...props
}: MenuPrimitive.Separator.Props) {
  return (
    <MenuPrimitive.Separator
      data-slot="dropdown-menu-separator"
      className={cn("-mx-1 my-1 h-px bg-line", className)}
      {...props}
    />
  )
}

export {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLinkItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
}
