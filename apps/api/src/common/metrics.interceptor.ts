import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Observable, tap } from 'rxjs';
import { MetricsService } from './metrics.service.js';

@Injectable()
export class MetricsInterceptor implements NestInterceptor {
  constructor(private readonly metrics: MetricsService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const http = context.switchToHttp();
    const request = http.getRequest<Request>();
    const response = http.getResponse<Response>();
    const startedAt = Date.now();
    const path = request.route?.path ? String(request.route.path) : request.path;

    const finish = (statusCode: number) => {
      this.metrics.record(request.method, path, statusCode, Date.now() - startedAt);
    };

    return next.handle().pipe(
      tap({
        next: () => finish(response.statusCode),
        error: (error: { status?: number; statusCode?: number }) => {
          finish(error.status ?? error.statusCode ?? 500);
        },
      }),
    );
  }
}
