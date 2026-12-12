// PROTOTYPE. Folder setting, always a path inside Downloads.
const DEFAULT_FOLDER = 'YouTube copies';
const cleanPart = s => s.replace(/[:*?"<>|\u0000-\u001f~]/g, ' ').replace(/^[. ]+|[. ]+$/g, '').trim();
const cleanFolder = s => String(s ?? '').split(/[\\/]+/).map(cleanPart).filter(Boolean).join('/');
