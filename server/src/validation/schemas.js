const { z } = require('zod');

/**
 * Zod schemas for every write endpoint.
 * Unknown fields are stripped (default zod behavior), so clients can
 * never smuggle in privileged fields like `role`.
 */

const signupSchema = z.object({
  email: z
    .string({ error: 'Email is required' })
    .email('A valid email is required')
    .max(254),
  password: z
    .string({ error: 'Password is required' })
    .min(6, 'Password must be at least 6 characters')
    .max(72, 'Password must be at most 72 characters'), // bcrypt input limit
  name: z
    .string({ error: 'Name is required' })
    .trim()
    .min(1, 'Name is required')
    .max(80),
  // NOTE: no `role` field — self-assigning ADMIN is impossible (M1).
});

const loginSchema = z.object({
  email: z.string({ error: 'Email is required' }).email('A valid email is required'),
  password: z.string({ error: 'Password is required' }).min(1, 'Password is required'),
});

const predictionSchema = z.object({
  innings: z.number({ error: 'innings is required' }).int().min(1).max(2),
  over: z.number({ error: 'over is required' }).int().min(1).max(50),
  bucket: z.enum(['0-5', '6-10', '11+'], { error: "bucket must be one of: 0-5, 6-10, 11+" }),
});

const chatSchema = z.object({
  text: z
    .string({ error: 'Message text is required' })
    .trim()
    .min(1, 'Message text is required')
    .max(500, 'Message too long (max 500 chars)'),
});

const askSchema = z.object({
  question: z
    .string({ error: 'Question is required' })
    .trim()
    .min(1, 'Question is required')
    .max(300, 'Question too long (max 300 chars)'),
});

const simulateSchema = z
  .object({
    inningsNumber: z.number().int().min(1).max(2).optional(),
    overNumber: z.number().int().min(1).max(50).optional(),
    ballInOver: z.number().int().min(1).max(10).optional(),
    batsmanId: z.string().optional(),
    bowlerId: z.string().optional(),
    runs: z.number().int().min(0).max(6).optional(),
    extras: z.number().int().min(0).max(7).optional(),
    extraType: z.enum(['WIDE', 'NO_BALL', 'BYE', 'LEG_BYE']).nullable().optional(),
    isLegal: z.boolean().optional(),
    isWicket: z.boolean().optional(),
    wicketKind: z
      .enum(['BOWLED', 'CAUGHT', 'LBW', 'RUN_OUT', 'STUMPED', 'HIT_WICKET'])
      .nullable()
      .optional(),
    // Optional delivery/shot attributes commentary may describe.
    meta: z
      .object({
        line: z.string().max(80).optional(),
        length: z.string().max(80).optional(),
        movement: z.string().max(80).optional(),
        bounce: z.string().max(80).optional(),
        shot: z.string().max(80).optional(),
        note: z.string().max(80).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

module.exports = {
  signupSchema,
  loginSchema,
  predictionSchema,
  chatSchema,
  askSchema,
  simulateSchema,
};
