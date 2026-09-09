import { Request, Response, NextFunction } from 'express';
import { ZodSchema } from 'zod';

export function validate(schema: ZodSchema) {
  return (req: Request, res: Response, next: NextFunction) => {
    const result = schema.safeParse({ ...req.body, ...req.query, ...req.params });
    if (!result.success) {
      return res.status(400).json({
        success: false,
        error: 'Dados inválidos',
        details: result.error.flatten().fieldErrors,
      });
    }
    req.body = result.data;
    next();
  };
}

export function validateQuery(schema: ZodSchema) {
  return (req: Request, res: Response, next: NextFunction) => {
    const result = schema.safeParse(req.query);
    if (!result.success) {
      return res.status(400).json({
        success: false,
        error: 'Parâmetros inválidos',
        details: result.error.flatten().fieldErrors,
      });
    }
    Object.assign(req.query, result.data);
    next();
  };
}

export function asyncHandler(fn: (req: Request, res: Response, next: NextFunction) => Promise<void>) {
  return (req: Request, res: Response, next: NextFunction) => {
    fn(req, res, next).catch(next);
  };
}

export function errorHandler(err: Error, _req: Request, res: Response, _next: NextFunction) {
  console.error('[Error]', err.message);
  const lower = err.message.toLowerCase();
  const status = lower.includes('não encontrado') || lower.includes('nao encontrado')
    ? 404
    : lower.includes('restrita') || lower.includes('sem permissão') || lower.includes('sem permissao')
      ? 403
      : 400;
  res.status(status).json({ success: false, error: err.message });
}
