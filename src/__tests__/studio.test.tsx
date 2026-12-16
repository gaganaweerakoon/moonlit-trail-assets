import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import JSZip from 'jszip';
import { beforeEach, describe, expect, it } from 'vitest';
import App from '../App';
import { buildExportProjectZip } from '../lib/exporter';
import { computeSha256 } from '../lib/hash';
import {
  MAX_BUNDLE_ZIP_BYTES,
  importChecklistCsv,
  importZipBundle,
} from '../lib/importer';
import { sanitizeRelativePath } from '../lib/paths';
import { clearAllProjectData, getBlob, loadProjectState } from '../lib/storage';

/**
 * TEST-ONLY SYNTHETIC FIXTURE BUILDER
 * Never imported or seeded into the production application.
 */
async function createSyntheticProjectBundleZip(): Promise<{
  bundleBytes: Uint8Array;
  nestedZipBytes: Uint8Array;
  pngBytes: Uint8Array;
  wavBytes: Uint8Array;
}> {
  // Minimal valid 1x1 PNG header bytes (synthetic test data only)
  const pngBytes = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44,
    0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f,
    0x15, 0xc4, 0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00,
    0x01, 0x00, 0x00, 0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49,
    0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
  ]);

  // Minimal RIFF/WAVE header bytes (synthetic test data only)
  const wavBytes = new Uint8Array([
    0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x41, 0x56, 0x45, 0x66, 0x6d, 0x74,
    0x20, 0x10, 0x00, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x44, 0xac, 0x00, 0x00, 0x88, 0x58,
    0x01, 0x00, 0x02, 0x00, 0x10, 0x00, 0x64, 0x61, 0x74, 0x61, 0x00, 0x00, 0x00, 0x00,
  ]);

  // Build nested ZIP archive
  const nested = new JSZip();
  nested.file('05_Audio/SFX/footstep_gravel.wav', wavBytes, { binary: true });
  nested.file('07_Season_Briefs/season_01_notes.txt', 'Moonlit Trail Season 1 Brief');
  const nestedZipBytes = await nested.generateAsync({ type: 'uint8array' });

  // Build root synthetic bundle ZIP
  const root = new JSZip();
  root.file('01_Characters/Lyra/Approved/lyra_idle.png', pngBytes, { binary: true });
  // Identical bytes under a different filename/path -> must trigger SHA-256 deduplication
  root.file('01_Characters/Lyra/Prototype/lyra_idle_copy.png', pngBytes, { binary: true });
  // Canonical environment & manifest files
  root.file('02_Environments/Reusable_Kit/pine_tree_meta.csv', 'asset,scale\npine_tree,1.0\n');
  // Unknown original file -> must remain Unclassified
  root.file('misc_drop/unmapped_sketch.txt', 'Unclassified original reference note');
  // Nested ZIP archive -> must be ingested as a browsable source archive + unpacked
  root.file('sub_packs/audio_and_briefs.zip', nestedZipBytes, { binary: true });
  // Zip-slip traversal attack entries -> must be strictly rejected
  root.file('../../evil_escape.txt', 'traversal payload');
  root.file('nested/../../escape_two.txt', 'nested traversal payload');

  const bundleBytes = await root.generateAsync({ type: 'uint8array' });
  return { bundleBytes, nestedZipBytes, pngBytes, wavBytes };
}

describe('Moonlit Trail Asset Studio — Import Engine, Safeguards & UI', () => {
  beforeEach(async () => {
    await clearAllProjectData();
  });

  it('rejects zip-slip traversal, absolute paths, and drive letters', () => {
    expect(sanitizeRelativePath('../../secret.txt').ok).toBe(false);
    expect(sanitizeRelativePath('folder/../../escape.png').ok).toBe(false);
    expect(sanitizeRelativePath('/absolute/path.png').ok).toBe(false);
    expect(sanitizeRelativePath('C:\\Windows\\system32\\cmd.exe').ok).toBe(false);
    expect(sanitizeRelativePath('01_Characters/Lyra/Approved/lyra_idle.png')).toEqual({
      ok: true,
      safePath: '01_Characters/Lyra/Approved/lyra_idle.png',
      filename: 'lyra_idle.png',
    });
  });

  it('imports synthetic ZIP bundle, preserves originals, rejects zip-slip, ingests nested ZIP, deduplicates by SHA-256, keeps unknowns unclassified, and round-trips export ZIP', async () => {
    const initial = await loadProjectState();
    expect(initial.assets).toHaveLength(0);
    expect(initial.sourceArchives).toHaveLength(0);

    const { bundleBytes, nestedZipBytes, pngBytes, wavBytes } =
      await createSyntheticProjectBundleZip();

    const { session, state } = await importZipBundle({
      name: 'synthetic_fixture_bundle.zip',
      bytes: bundleBytes,
    });

    // Exact counts:
    // Unique extracted assets:
    // 1) lyra_idle.png (01_Characters/Lyra/Approved)
    // 2) pine_tree_meta.csv (02_Environments/Reusable_Kit)
    // 3) unmapped_sketch.txt (Unclassified)
    // 4) footstep_gravel.wav (from nested ZIP -> 05_Audio/SFX)
    // 5) season_01_notes.txt (from nested ZIP -> 07_Season_Briefs)
    expect(state.assets).toHaveLength(5);
    expect(session.importedAssets).toBe(5);

    // Source archives: root ZIP + nested ZIP
    expect(state.sourceArchives).toHaveLength(2);
    const rootArch = state.sourceArchives.find(
      (a) => a.originalFilename === 'synthetic_fixture_bundle.zip'
    );
    const nestedArch = state.sourceArchives.find(
      (a) => a.originalFilename === 'audio_and_briefs.zip'
    );
    expect(rootArch).toBeDefined();
    expect(nestedArch).toBeDefined();
    expect(nestedArch?.isNested).toBe(true);
    expect(nestedArch?.parentArchiveId).toBe(rootArch?.id);

    // Verify original ZIP bytes preserved verbatim in IndexedDB
    const storedRootZip = await getBlob(rootArch!.sha256);
    expect(storedRootZip?.bytes).toEqual(bundleBytes);
    const storedNestedZip = await getBlob(nestedArch!.sha256);
    expect(storedNestedZip?.bytes).toEqual(nestedZipBytes);

    // Verify zip-slip entries rejected and never added to assets
    expect(session.rejectedCount).toBe(2);
    expect(rootArch?.rejectedCount).toBe(2);
    expect(state.assets.some((a) => a.originalFilename.includes('evil'))).toBe(false);
    expect(state.assets.some((a) => a.originalFilename.includes('passwd'))).toBe(false);

    // Verify SHA-256 deduplication caught lyra_idle_copy.png
    expect(state.duplicates).toHaveLength(1);
    expect(state.duplicates[0].duplicateFilename).toBe('lyra_idle_copy.png');
    expect(state.duplicates[0].existingFilename).toBe('lyra_idle.png');

    // Verify canonical classification & unknown original left Unclassified
    const lyraAsset = state.assets.find((a) => a.originalFilename === 'lyra_idle.png');
    expect(lyraAsset?.folderPath).toBe('01_Characters/Lyra/Approved');
    const lyraBlob = await getBlob(lyraAsset!.sha256);
    expect(lyraBlob?.bytes).toEqual(pngBytes);

    const wavAsset = state.assets.find((a) => a.originalFilename === 'footstep_gravel.wav');
    expect(wavAsset?.folderPath).toBe('05_Audio/SFX');
    expect(wavAsset?.sourceType).toBe('nested_zip');
    const wavBlob = await getBlob(wavAsset!.sha256);
    expect(wavBlob?.bytes).toEqual(wavBytes);

    const unknownAsset = state.assets.find((a) => a.originalFilename === 'unmapped_sketch.txt');
    expect(unknownAsset?.folderPath).toBe('Unclassified');
    expect(unknownAsset?.classificationStatus).toBe('unclassified');

    // Verify checklist CSV placeholders do NOT increment imported assets
    const csvResult = await importChecklistCsv({
      name: 'season1_checklist.csv',
      text: [
        'asset_name,expected_path,target_folder,category',
        'lyra_idle.png,01_Characters/Lyra/Approved/lyra_idle.png,01_Characters/Lyra/Approved,Character',
        'future_boss_theme.ogg,05_Audio/Music/future_boss_theme.ogg,05_Audio/Music,Audio',
      ].join('\n'),
    });
    expect(csvResult.state.checklistItems).toHaveLength(2);
    expect(csvResult.state.assets).toHaveLength(5); // Still strictly 5 imported assets!

    // Export downloadable project ZIP and verify restore on a clean database
    const exportedZipBytes = await buildExportProjectZip(csvResult.state);
    const parsedExport = await JSZip.loadAsync(exportedZipBytes);
    expect(parsedExport.file('moonlit-trail-manifest.json')).not.toBeNull();
    expect(parsedExport.file('00_Source_Archives/synthetic_fixture_bundle.zip')).not.toBeNull();
    expect(parsedExport.file('01_Characters/Lyra/Approved/lyra_idle.png')).not.toBeNull();
    expect(parsedExport.file('Unclassified/unmapped_sketch.txt')).not.toBeNull();

    // Clear DB completely (simulating another device) and restore from exported project ZIP
    await clearAllProjectData();
    expect((await loadProjectState()).assets).toHaveLength(0);

    const restored = await importZipBundle({
      name: 'moonlit-trail-project-backup.zip',
      bytes: exportedZipBytes,
    });
    expect(restored.session.sourceKind).toBe('project_restore');
    expect(restored.state.assets).toHaveLength(5);
    expect(restored.state.checklistItems).toHaveLength(2);
    const restoredPngHash = await computeSha256(pngBytes);
    expect((await getBlob(restoredPngHash))?.bytes).toEqual(pngBytes);
  });

  it('rejects ZIP bundles larger than 250 MB without importing', async () => {
    const oversizedFile = {
      name: 'too_large.zip',
      size: MAX_BUNDLE_ZIP_BYTES + 1,
      arrayBuffer: async () => new ArrayBuffer(0),
    } as unknown as File;

    const { session, state } = await importZipBundle(oversizedFile);
    expect(session.errorCount).toBe(1);
    expect(session.importedAssets).toBe(0);
    expect(state.assets).toHaveLength(0);
  });

  it('opens on Import screen with 0 assets, disabled generation controls, and renders real imported files in Library and Verification views', async () => {
    render(<App />);

    // Opens on Import screen with 0 assets and mandatory banner
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Import Project Bundle' })).toBeInTheDocument();
    });
    expect(screen.getByTestId('metric-imported-assets')).toHaveTextContent('0');
    expect(screen.getByTestId('metric-source-archives')).toHaveTextContent('0');
    expect(screen.getAllByText('Import and organize before generation').length).toBeGreaterThan(0);

    // Generation buttons are strictly disabled
    const disabledGenBtn = screen.getByRole('button', { name: /Generate Images \(Disabled\)/i });
    expect(disabledGenBtn).toBeDisabled();

    // Verify the visible, accessible, keyboard-focusable native file input replaces any ZIP proxy button
    expect(
      screen.queryByRole('button', { name: /Import Project Bundle \(\.zip\)/i })
    ).not.toBeInTheDocument();

    const input = screen.getByLabelText('Choose project ZIP') as HTMLInputElement;
    expect(input.tagName).toBe('INPUT');
    expect(input.type).toBe('file');
    expect(input.accept).toBe('.zip,application/zip,application/x-zip-compressed');
    expect(input.multiple).toBe(true);
    expect(input).toBeVisible();
    expect(input).not.toHaveClass('hidden');
    input.focus();
    expect(input).toHaveFocus();

    // Trigger real local ZIP bundle import via the native file input (2 ZIPs serially)
    const { bundleBytes } = await createSyntheticProjectBundleZip();
    const zipCopy = new Uint8Array(bundleBytes.byteLength);
    zipCopy.set(bundleBytes);
    const zipFile1 = new File([zipCopy.buffer], 'synthetic_ui_bundle.zip', {
      type: 'application/zip',
    });
    Object.defineProperty(zipFile1, 'arrayBuffer', {
      value: async () => zipCopy.buffer,
    });

    const secondZip = new JSZip();
    secondZip.file('04_UI/hud_compass.txt', 'HUD compass layout spec');
    const secondZipBytes = await secondZip.generateAsync({ type: 'uint8array' });
    const zipCopy2 = new Uint8Array(secondZipBytes.byteLength);
    zipCopy2.set(secondZipBytes);
    const zipFile2 = new File([zipCopy2.buffer], 'synthetic_ui_addon.zip', {
      type: 'application/zip',
    });
    Object.defineProperty(zipFile2, 'arrayBuffer', {
      value: async () => zipCopy2.buffer,
    });

    fireEvent.change(input, { target: { files: [zipFile1, zipFile2] } });

    await waitFor(() => {
      expect(screen.getByTestId('metric-imported-assets')).toHaveTextContent('6');
    });
    expect(screen.getByTestId('metric-source-archives')).toHaveTextContent('3');
    expect(screen.getByTestId('metric-duplicates')).toHaveTextContent('1');

    // Verify per-file receipts are rendered for both serially imported ZIPs
    const receipts = screen.getByTestId('zip-import-receipts');
    expect(receipts).toHaveTextContent('synthetic_ui_bundle.zip');
    expect(receipts).toHaveTextContent('synthetic_ui_addon.zip');
    expect(receipts).toHaveTextContent('2 processed');

    // Switch to Library folder view and verify canonical tree + file selection
    fireEvent.click(screen.getByRole('button', { name: 'Library' }));
    await waitFor(() => {
      expect(screen.getByText('00_Source_Archives')).toBeInTheDocument();
    });
    expect(screen.getByText('01_Characters')).toBeInTheDocument();
    expect(screen.getByText('02_Environments')).toBeInTheDocument();
    expect(screen.getByText('03_Props_and_VFX')).toBeInTheDocument();
    expect(screen.getByText('04_UI')).toBeInTheDocument();
    expect(screen.getByText('05_Audio')).toBeInTheDocument();
    expect(screen.getByText('06_QA_Manifests')).toBeInTheDocument();
    expect(screen.getByText('07_Season_Briefs')).toBeInTheDocument();
    expect(screen.getByText('lyra_idle.png')).toBeInTheDocument();
    expect(screen.getByText('hud_compass.txt')).toBeInTheDocument();
    expect(screen.getByText('unmapped_sketch.txt')).toBeInTheDocument();

    // Inspect 00_Source_Archives and verify ZIP inventory preview
    fireEvent.click(screen.getByRole('button', { name: /00_Source_Archives/ }));
    await waitFor(() => {
      expect(screen.getByText('synthetic_ui_bundle.zip')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByText('synthetic_ui_bundle.zip'));
    await waitFor(() => {
      expect(screen.getByText(/ZIP Inventory/i)).toBeInTheDocument();
    });

    // Switch to Verification view and confirm archives, mappings, duplicates, and rejected entries
    fireEvent.click(screen.getByRole('button', { name: 'Verification' }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Import Verification' })).toBeInTheDocument();
    });
    expect(screen.getByText('synthetic_ui_bundle.zip')).toBeInTheDocument();
    expect(screen.getByText('synthetic_ui_addon.zip')).toBeInTheDocument();
    expect(screen.getByText('audio_and_briefs.zip')).toBeInTheDocument();
  });
});
