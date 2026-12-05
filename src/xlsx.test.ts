import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { buildXlsx } from './xlsx';

describe('Excel export',()=>{it('creates a workbook with escaped text and numeric amounts',()=>{const bytes=buildXlsx([{name:'Students',headers:['Name','Fee'],rows:[['A & B <School>',2500]]}]);const files=unzipSync(bytes),sheet=strFromU8(files['xl/worksheets/sheet1.xml']);expect(strFromU8(files['xl/workbook.xml'])).toContain('Students');expect(sheet).toContain('A &amp; B &lt;School&gt;');expect(sheet).toContain('<v>2500</v>');});});
