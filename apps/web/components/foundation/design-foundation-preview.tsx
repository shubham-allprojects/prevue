'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { toast } from '@/components/ui/toast';
import { Skeleton } from '@/components/ui/skeleton';
import { LoadingIndicator } from '@/components/ui/loading-indicator';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';

export function DesignFoundationPreview() {
  const [density, setDensity] = useState('compact');
  const [confirmed, setConfirmed] = useState(false);

  return (
    <section className="space-y-5" aria-labelledby="foundation-primitives-heading">
      <div className="space-y-1">
        <h2 id="foundation-primitives-heading" className="text-sm font-medium text-foreground">
          Shared interface primitives
        </h2>
        <p className="text-sm text-muted-foreground">
          These controls belong to the design foundation. They do not start product workflows.
        </p>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-3 rounded-lg border border-border bg-surface p-4 shadow-xs">
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              onClick={() => {
                toast.add({ title: 'Primary button activated', type: 'info' });
              }}
            >
              Primary
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                toast.add({ title: 'Secondary button activated', type: 'info' });
              }}
            >
              Secondary
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                toast.add({ title: 'Outline button activated', type: 'info' });
              }}
            >
              Outline
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                toast.add({ title: 'Ghost button activated', type: 'info' });
              }}
            >
              Ghost
            </Button>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="foundation-label">Label</Label>
            <Input id="foundation-label" placeholder="Compact input" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="foundation-density">Density</Label>
            <Select
              value={density}
              onValueChange={(value) => {
                if (typeof value === 'string') {
                  setDensity(value);
                }
              }}
            >
              <SelectTrigger id="foundation-density" className="w-full">
                <SelectValue placeholder="Select density" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="compact">Compact</SelectItem>
                <SelectItem value="comfortable">Comfortable</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-wrap gap-2">
            <Badge>Default</Badge>
            <Badge variant="secondary">Secondary</Badge>
            <Badge variant="success">Success</Badge>
            <Badge variant="warning">Warning</Badge>
            <Badge variant="info">Info</Badge>
            <Badge variant="destructive">Error</Badge>
          </div>
        </div>

        <div className="space-y-3 rounded-lg border border-border bg-surface p-4 shadow-xs">
          <div className="flex flex-wrap gap-2">
            <Dialog>
              <DialogTrigger render={<Button type="button" variant="outline" />}>
                Open dialog
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Dialog</DialogTitle>
                  <DialogDescription>
                    Shared dialog primitive with keyboard focus management.
                  </DialogDescription>
                </DialogHeader>
                <DialogFooter showCloseButton />
              </DialogContent>
            </Dialog>
            <ConfirmDialog
              title="Confirm action"
              description="This confirmation dialog is part of the shared foundation."
              confirmLabel="Confirm"
              trigger={
                <Button type="button" variant="outline">
                  Confirm action
                </Button>
              }
              onConfirm={() => {
                setConfirmed(true);
                toast.add({
                  title: 'Confirmed',
                  description: 'The confirmation dialog completed.',
                  type: 'success',
                });
              }}
            />
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button type="button" variant="outline" />}>
                Open menu
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                <DropdownMenuItem
                  onClick={() => {
                    toast.add({
                      title: 'Menu item selected',
                      type: 'info',
                    });
                  }}
                >
                  Notify
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <Tooltip>
              <TooltipTrigger render={<Button type="button" variant="outline" />}>
                Hover for tooltip
              </TooltipTrigger>
              <TooltipContent>Tooltip content</TooltipContent>
            </Tooltip>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                toast.add({
                  title: 'Foundation toast',
                  description: 'Toast notifications are available.',
                  type: 'success',
                });
              }}
            >
              Show toast
            </Button>
          </div>
          {confirmed ? (
            <p className="text-sm text-muted-foreground">Confirmation recorded for this session.</p>
          ) : null}
          <Tabs defaultValue="loading">
            <TabsList>
              <TabsTrigger value="loading">Loading</TabsTrigger>
              <TabsTrigger value="empty">Empty</TabsTrigger>
              <TabsTrigger value="error">Error</TabsTrigger>
            </TabsList>
            <TabsContent value="loading" className="space-y-3 pt-2">
              <LoadingIndicator label="Loading foundation preview" />
              <div className="space-y-2">
                <Skeleton className="h-4 w-2/3" />
                <Skeleton className="h-4 w-1/2" />
              </div>
            </TabsContent>
            <TabsContent value="empty" className="pt-2">
              <EmptyState
                title="No items yet"
                description="Empty states use this shared primitive."
              />
            </TabsContent>
            <TabsContent value="error" className="pt-2">
              <ErrorState
                title="Unable to load"
                description="Error states use this shared primitive."
              />
            </TabsContent>
          </Tabs>
        </div>
      </div>
    </section>
  );
}
