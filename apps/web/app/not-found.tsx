import type { Metadata } from 'next';
import { NotFoundView } from '@/components/not-found/not-found-view';

export const metadata: Metadata = {
  title: '404 - Page Not Found',
  description:
    "The page you're looking for doesn't exist, has been moved, or is no longer available.",
};

export default function NotFound() {
  return <NotFoundView />;
}
