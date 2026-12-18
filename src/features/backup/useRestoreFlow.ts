/**
 * Shared restore flow controller used by Backup & restore, Onboarding, and
 * Recovery: picker + validation loading state, restore preview lifecycle,
 * optional backup-first step, apply-in-flight guard, and typed service result
 * routing. Presentation stays in `RestorePreviewModal`.
 */
import { useEffect, useRef, useState } from 'react';
import type { IncidentNoticeView } from '@/copy/presenters';
import { fireAndForget } from '@/core/event-action';
import { isCancelled, type AppFailure, type SafeSource, type SafeTrigger } from '@/domain/errors';
import {
  incidentViewFromError,
  incidentViewFromFailure,
  incidentViewFromUnknown,
} from '@/providers/query';
import type { BackupService } from '@/services/backup-service';
import type {
  PreparedRestore,
  RestoreApplyOutcome,
  RestoreService,
} from '@/services/restore-service';

export type RestoredResult = Extract<RestoreApplyOutcome, { readonly outcome: 'restored' }>;
export type ReopenedRecovery = Extract<
  Extract<RestoreApplyOutcome, { readonly outcome: 'failed' }>['recovery'],
  { readonly kind: 'reopened' }
>;

export interface RestoreFlowOptions {
  readonly restore: RestoreService;
  readonly backup?: BackupService;
  readonly source: SafeSource;
  readonly trigger?: SafeTrigger;
  readonly onRestored: (result: RestoredResult) => void | Promise<void>;
  readonly onRecovered?: (recovery: ReopenedRecovery) => void | Promise<void>;
  readonly onFatalFailure?: (failure: AppFailure) => void;
  readonly onBackupFirstSaved?: () => void | Promise<void>;
}

export interface RestoreFlowState {
  readonly prepared: PreparedRestore | null;
  readonly picking: boolean;
  readonly applying: boolean;
  readonly screenError: IncidentNoticeView | null;
  readonly previewError: IncidentNoticeView | null;
  readonly backupFirstBusy: boolean;
  readonly backupFirstError: IncidentNoticeView | null;
  readonly chooseFile: () => void;
  readonly closePreview: () => void;
  readonly confirmApply: () => void;
  readonly backupFirst: () => void;
}

function noticeFromError(error: unknown): IncidentNoticeView | null {
  if (isCancelled(error)) return null;
  return incidentViewFromError(error) ?? incidentViewFromUnknown(error);
}

export function useRestoreFlow(options: RestoreFlowOptions): RestoreFlowState {
  const [prepared, setPrepared] = useState<PreparedRestore | null>(null);
  const [picking, setPicking] = useState(false);
  const [applying, setApplying] = useState(false);
  const [screenError, setScreenError] = useState<IncidentNoticeView | null>(null);
  const [previewError, setPreviewError] = useState<IncidentNoticeView | null>(null);
  const [backupFirstBusy, setBackupFirstBusy] = useState(false);
  const [backupFirstError, setBackupFirstError] = useState<IncidentNoticeView | null>(null);
  const pickingRef = useRef(false);
  const applyingRef = useRef(false);
  const backupFirstRef = useRef(false);
  const preparedRef = useRef<PreparedRestore | null>(null);
  const optionsRef = useRef(options);
  useEffect(() => {
    optionsRef.current = options;
  }, [options]);

  const chooseFileAsync = async (): Promise<void> => {
    const currentOptions = optionsRef.current;
    if (pickingRef.current || applyingRef.current || preparedRef.current !== null) return;
    pickingRef.current = true;
    setPicking(true);
    try {
      const result = await currentOptions.restore.pickAndValidateBackup({
        source: currentOptions.source,
        trigger: currentOptions.trigger ?? 'mutation',
      });
      if (!result.ok) {
        const view = noticeFromError(result.error);
        if (view !== null) setScreenError(view);
        return;
      }
      setScreenError(null);
      setPreviewError(null);
      setBackupFirstError(null);
      preparedRef.current = result.value;
      setPrepared(result.value);
    } catch (error: unknown) {
      setScreenError(incidentViewFromUnknown(error));
    } finally {
      pickingRef.current = false;
      setPicking(false);
    }
  };

  const chooseFile = (): void => {
    fireAndForget(chooseFileAsync(), (error: unknown) => {
      setScreenError(incidentViewFromUnknown(error));
      pickingRef.current = false;
      setPicking(false);
    });
  };

  const closePreview = (): void => {
    if (applyingRef.current) return;
    preparedRef.current = null;
    setPrepared(null);
    setPreviewError(null);
    setBackupFirstError(null);
  };

  const confirmApply = (): void => {
    if (applyingRef.current) return;
    const current = preparedRef.current;
    if (current === null) return;
    const work = async (): Promise<void> => {
      const currentOptions = optionsRef.current;
      applyingRef.current = true;
      setApplying(true);
      setPreviewError(null);
      try {
        const result = await currentOptions.restore.applyRestore(
          current.backup,
          current.pickedDisplayName,
        );
        if (result.outcome === 'restored') {
          setScreenError(null);
          setPreviewError(null);
          setBackupFirstError(null);
          preparedRef.current = null;
          setPrepared(null);
          await currentOptions.onRestored(result);
          return;
        }
        if (result.recovery.kind === 'reopened') {
          await currentOptions.onRecovered?.(result.recovery);
        } else if (result.recovery.kind === 'recovery') {
          currentOptions.onFatalFailure?.(result.failure);
        }
        setPreviewError(incidentViewFromFailure(result.failure));
      } catch (error: unknown) {
        setPreviewError(incidentViewFromUnknown(error));
      } finally {
        applyingRef.current = false;
        setApplying(false);
      }
    };
    fireAndForget(work(), (error: unknown) => {
      setPreviewError(incidentViewFromUnknown(error));
      applyingRef.current = false;
      setApplying(false);
    });
  };

  const backupFirst = (): void => {
    const current = preparedRef.current;
    const currentOptions = optionsRef.current;
    if (
      current === null ||
      applyingRef.current ||
      backupFirstRef.current ||
      currentOptions.backup === undefined ||
      !current.hasCurrentDataToBackUp
    ) {
      return;
    }
    const backupService = currentOptions.backup;
    const work = async (): Promise<void> => {
      backupFirstRef.current = true;
      setBackupFirstBusy(true);
      setBackupFirstError(null);
      try {
        const result = await backupService.exportBackup({
          source: currentOptions.source,
          trigger: currentOptions.trigger ?? 'mutation',
        });
        if (!result.ok) {
          const view = noticeFromError(result.error);
          if (view !== null) setBackupFirstError(view);
          return;
        }
        if (result.value.outcome === 'cancelled') return;
        if (result.value.outcome === 'partial') {
          setBackupFirstError(incidentViewFromFailure(result.value.failure));
          return;
        }
        await currentOptions.onBackupFirstSaved?.();
      } catch (error: unknown) {
        setBackupFirstError(incidentViewFromUnknown(error));
      } finally {
        backupFirstRef.current = false;
        setBackupFirstBusy(false);
      }
    };
    fireAndForget(work(), (error: unknown) => {
      setBackupFirstError(incidentViewFromUnknown(error));
      backupFirstRef.current = false;
      setBackupFirstBusy(false);
    });
  };

  return {
    prepared,
    picking,
    applying,
    screenError,
    previewError,
    backupFirstBusy,
    backupFirstError,
    chooseFile,
    closePreview,
    confirmApply,
    backupFirst,
  };
}
