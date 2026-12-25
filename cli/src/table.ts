import type { ParseArgsConfig } from 'node:util';
import * as commands from './commands.ts';
import { mail } from './mail.ts';
import type { Output } from './out.ts';

type Handler = (out: Output, args: commands.Args) => Promise<void>;

/** The commands, and the options each takes. */
export const TABLE: Record<string, { run: Handler; options?: ParseArgsConfig['options'] }> = {
  login: {
    run: commands.login,
    options: { server: { type: 'string' }, ref: { type: 'string' } },
  },
  logout: { run: commands.logout },
  whoami: { run: commands.whoami },
  ls: { run: commands.ls },
  new: {
    run: commands.create,
    options: {
      dir: { type: 'string' },
      'no-pull': { type: 'boolean' },
      theme: { type: 'string' },
      'theme-from': { type: 'string' },
      folder: { type: 'string' },
      workspace: { type: 'string' },
      drive: { type: 'string' },
      from: { type: 'string' },
    },
  },
  mv: {
    run: commands.mv,
    options: {
      name: { type: 'string' },
      workspace: { type: 'string' },
      drive: { type: 'string' },
      from: { type: 'string' },
      seat: { type: 'string', multiple: true },
      dry: { type: 'boolean' },
    },
  },
  mkdir: { run: commands.mkdir },
  pull: { run: commands.pull },
  outline: {
    run: commands.outline,
    options: {
      deck: { type: 'string' },
      after: { type: 'string' },
      before: { type: 'string' },
      chapter: { type: 'string' },
      start: { type: 'boolean' },
      title: { type: 'string' },
      hidden: { type: 'boolean' },
      all: { type: 'boolean' },
    },
  },
  notes: {
    run: commands.notes,
    options: {
      deck: { type: 'string' },
      notes: { type: 'string' },
      caption: { type: 'string' },
    },
  },
  check: {
    run: commands.check,
    options: {
      types: { type: 'boolean' },
      follow: { type: 'string' },
      version: { type: 'string' },
    },
  },
  push: {
    run: commands.push,
    options: {
      message: { type: 'string', short: 'm' },
      publish: { type: 'string' },
      follow: { type: 'string' },
      version: { type: 'string' },
    },
  },
  open: {
    run: commands.open,
    options: {
      deck: { type: 'string' },
      print: { type: 'boolean' },
    },
  },
  skill: { run: commands.skill },
  comments: {
    run: commands.comments,
    options: {
      deck: { type: 'string' },
      out: { type: 'string' },
      'no-pictures': { type: 'boolean' },
    },
  },
  mail: {
    run: mail,
    options: {
      inbox: { type: 'string' },
      label: { type: 'string', multiple: true },
      max: { type: 'string' },
      page: { type: 'string' },
      thread: { type: 'string' },
      draft: { type: 'string' },
      add: { type: 'string', multiple: true },
      remove: { type: 'string', multiple: true },
      archive: { type: 'boolean' },
      read: { type: 'boolean' },
      unread: { type: 'boolean' },
      star: { type: 'boolean' },
      restore: { type: 'boolean' },
      // Sort's before `trash`: refused, naming it.
      trash: { type: 'boolean' },
      untrash: { type: 'boolean' },
      to: { type: 'string', multiple: true },
      cc: { type: 'string', multiple: true },
      bcc: { type: 'string', multiple: true },
      subject: { type: 'string' },
      reply: { type: 'string' },
      text: { type: 'string' },
    },
  },
  render: {
    run: commands.render,
    options: {
      all: { type: 'boolean' },
      film: { type: 'boolean' },
      frames: { type: 'string' },
      out: { type: 'string' },
      scale: { type: 'string' },
      deck: { type: 'string' },
      message: { type: 'string', short: 'm' },
      rev: { type: 'string' },
    },
  },
};
