import { type Bytes, text, view } from "../shared/binary.ts";
import type { CodeRange, MappedSection } from "./image.ts";
import { arm64DirectBranchTarget } from "./references.ts";

type LoadSegment = {
    offset: number;
    address: number;
    size: number;
    executable: boolean;
};

type Section = {
    name: string;
    type: number;
    flags: number;
    address: number;
    offset: number;
    size: number;
};

export function readElf(bytes: Bytes) {
    const data = view(bytes);
    const is64Bit = bytes[4] === 2;
    const headerSize = is64Bit ? 64 : 52;
    if (
        data.byteLength < headerSize ||
        data.getUint32(0) !== 0x7f454c46 ||
        (bytes[4] !== 1 && !is64Bit) ||
        bytes[5] !== 1 ||
        bytes[6] !== 1 ||
        data.getUint16(16, true) !== 3
    ) {
        throw new Error("Expected a little-endian ELF shared library.");
    }

    function fileWord(offset: number) {
        const value = is64Bit ? Number(data.getBigUint64(offset, true)) : data.getUint32(offset, true);
        if (!Number.isSafeInteger(value)) {
            throw new Error("ELF value exceeds the supported integer range.");
        }
        return value;
    }

    function* headers(table: number, stride: number, count: number, minimumSize: number) {
        if (table < headerSize || stride < minimumSize || table + stride * count > bytes.length) {
            throw new Error("Invalid ELF header table.");
        }
        for (let index = 0; index < count; index++) {
            yield table + index * stride;
        }
    }

    const loads: LoadSegment[] = [];
    const programTable = fileWord(is64Bit ? 32 : 28);
    const programStride = data.getUint16(is64Bit ? 54 : 42, true);
    const programCount = data.getUint16(is64Bit ? 56 : 44, true);
    for (const header of headers(programTable, programStride, programCount, is64Bit ? 56 : 32)) {
        if (data.getUint32(header, true) !== 1) {
            continue;
        }
        const flags = data.getUint32(header + (is64Bit ? 4 : 24), true);
        const offset = fileWord(header + (is64Bit ? 8 : 4));
        const address = fileWord(header + (is64Bit ? 16 : 8));
        const size = fileWord(header + (is64Bit ? 32 : 16));
        const memorySize = fileWord(header + (is64Bit ? 40 : 20));
        if (size > memorySize || offset + size > bytes.length || !Number.isSafeInteger(address + memorySize)) {
            throw new Error("Invalid ELF load segment.");
        }
        if (size) {
            loads.push({ offset, address, size, executable: (flags & 1) !== 0 });
        }
    }

    const sectionTable = fileWord(is64Bit ? 40 : 32);
    const sectionStride = data.getUint16(is64Bit ? 58 : 46, true);
    const sectionCount = data.getUint16(is64Bit ? 60 : 48, true);
    const namesIndex = data.getUint16(is64Bit ? 62 : 50, true);
    if (!sectionTable || !namesIndex || namesIndex >= sectionCount) {
        throw new Error("Phoenix host patching requires named ELF sections.");
    }

    function readSection(header: number) {
        return {
            type: data.getUint32(header + 4, true),
            flags: data.getUint32(header + 8, true),
            address: fileWord(header + (is64Bit ? 16 : 12)),
            offset: fileWord(header + (is64Bit ? 24 : 16)),
            size: fileWord(header + (is64Bit ? 32 : 20))
        };
    }

    const sectionHeaders = [...headers(sectionTable, sectionStride, sectionCount, is64Bit ? 64 : 40)];
    const namesSection = readSection(sectionHeaders[namesIndex]);
    if (namesSection.type !== 3 || namesSection.offset + namesSection.size > bytes.length) {
        throw new Error("Invalid ELF section names.");
    }
    const names = bytes.subarray(namesSection.offset, namesSection.offset + namesSection.size);
    const sections = sectionHeaders.map(header => {
        const start = data.getUint32(header, true);
        const end = names.indexOf(0, start);
        if (end < 0) {
            throw new Error("Invalid ELF section name.");
        }
        return { name: text.decode(names.subarray(start, end)), ...readSection(header) };
    });

    function mappedSection(section: Section, executable = false) {
        const mapped = loads.some(load => {
            const delta = section.offset - load.offset;
            return (
                (!executable || load.executable) &&
                delta >= 0 &&
                delta <= load.size - section.size &&
                delta === section.address - load.address
            );
        });
        if (!mapped || !section.size) {
            throw new Error(`ELF section ${section.name} is outside its load mapping.`);
        }
        return { address: section.address, bytes: bytes.subarray(section.offset, section.offset + section.size) };
    }

    function section(name: string, executable = false) {
        const entry = sections.find(section => section.name === name);
        if (!entry || (entry.flags & 2) === 0 || entry.type === 8) {
            throw new Error(`Missing mapped ELF section ${name}.`);
        }
        if (executable && (entry.type !== 1 || (entry.flags & 4) === 0)) {
            throw new Error(`ELF section ${name} is not executable code.`);
        }
        return mappedSection(entry, executable);
    }

    return {
        machine: data.getUint16(18, true),
        is64Bit,
        sectionTableEnd: sectionTable + sectionStride * sectionCount,
        section,
        dataSegments: loads
            .filter(load => !load.executable)
            .map(load => ({ address: load.address, bytes: bytes.subarray(load.offset, load.offset + load.size) })),
        relocations: sections
            .filter(
                section =>
                    (section.type === 4 || section.type === 0x60000002) && (section.flags & 2) !== 0 && section.size
            )
            .map(section => ({ packed: section.type === 0x60000002, data: view(mappedSection(section).bytes) }))
    };
}

const arm64Nop = 0xd503201f;

function arm64CallTargetLookup(code: MappedSection) {
    const instructions = view(code.bytes);
    // One bit per instruction keeps the index small even for large Android libraries.
    const targets = new Uint8Array(Math.ceil(instructions.byteLength / 32));
    for (let offset = 0; offset <= instructions.byteLength - 4; offset += 4) {
        const instruction = instructions.getUint32(offset, true);
        if ((instruction & 0xfc000000) >>> 0 !== 0x94000000) {
            continue;
        }
        const target = arm64DirectBranchTarget(instruction, offset);
        if (target >= 0 && target < instructions.byteLength) {
            const index = target / 4;
            targets[index >>> 3] |= 1 << (index & 7);
        }
    }

    return (address: number) => {
        const index = (address - code.address) / 4;
        return (targets[index >>> 3] & (1 << (index & 7))) !== 0;
    };
}

function isArm64Terminator(instruction: number) {
    return (
        (instruction & 0xfffffc1f) >>> 0 === 0xd65f0000 || // ret
        instruction === 0xd65f0bff || // retaa
        instruction === 0xd65f0fff || // retab
        (instruction & 0xfffffc1f) >>> 0 === 0xd61f0000 || // br
        (instruction & 0xfffffbff) >>> 0 === 0xd61f0000 || // braaz / brabz
        (instruction & 0xfc000000) >>> 0 === 0x14000000 || // b
        (instruction & 0xffe0001f) >>> 0 === 0xd4200000 || // brk
        (instruction & 0xffff0000) >>> 0 === 0 // udf
    );
}

function isArm64Prologue(instruction: number) {
    return (
        (instruction & 0xffc07fff) >>> 0 === 0xa9807bfd || // stp x29, x30, [sp, #-n]!
        (instruction & 0xff8003ff) >>> 0 === 0xd10003ff || // sub sp, sp, #n
        instruction === 0xd503233f || // paciasp
        instruction === 0xd503237f || // pacibsp
        instruction === 0xd503245f || // bti c
        instruction === 0xd50324df // bti jc
    );
}

// Walks back from an address to the nearest prologue that directly follows a terminator
// (or alignment padding after one), without crossing another terminator.
function arm64FunctionStart(code: MappedSection, lowest: number, address: number) {
    const instructions = view(code.bytes);
    const at = (target: number) => instructions.getUint32(target - code.address, true);
    const floor = Math.max(lowest, address - 0x10000);
    if ((address - code.address) % 4 !== 0) {
        return undefined;
    }
    for (let cursor = address - 4; cursor >= floor; cursor -= 4) {
        if (!isArm64Terminator(at(cursor))) {
            continue;
        }
        let start = cursor + 4;
        while (start < address && at(start) === arm64Nop) {
            start += 4;
        }
        return start < address && isArm64Prologue(at(start)) ? start : undefined;
    }
    return undefined;
}

function createUnwindReader(elf: ReturnType<typeof readElf>, code: MappedSection) {
    const table = elf.section(".eh_frame_hdr");
    const entries = view(table.bytes);
    const codeEnd = code.address + code.bytes.length;
    const entrySize = 8;

    // DWARF version 1 with a PC-relative frame pointer and data-relative signed table offsets.
    if (entries.byteLength < 12 || entries.getUint32(0) !== 0x011b033b) {
        throw new Error("Unsupported Phoenix host .eh_frame_hdr encoding.");
    }
    const count = entries.getUint32(8, true);
    if (count > (entries.byteLength - 12) / entrySize) {
        throw new Error("Truncated Phoenix host .eh_frame_hdr.");
    }

    const frame = elf.section(".eh_frame");
    const frameData = view(frame.bytes);
    function startAt(index: number) {
        return table.address + entries.getInt32(12 + index * entrySize, true);
    }

    function endAt(index: number, start: number) {
        const address = table.address + entries.getInt32(16 + index * entrySize, true);
        const offset = address - frame.address;
        if (offset < 0 || offset > frameData.byteLength - 16) {
            throw new Error("Phoenix host function has no .eh_frame record.");
        }
        const size = frameData.getUint32(offset, true);
        const initialLocation = address + 8 + frameData.getInt32(offset + 8, true);
        const length = frameData.getInt32(offset + 12, true);
        if (size < 12 || size > frameData.byteLength - offset - 4 || initialLocation !== start || length <= 0) {
            throw new Error("Unsupported Phoenix host .eh_frame function record.");
        }
        return start + length;
    }

    function findEntry(address: number) {
        let low = 0;
        let high = count;
        while (low < high) {
            const middle = Math.floor((low + high) / 2);
            if (startAt(middle) <= address) {
                low = middle + 1;
            } else {
                high = middle;
            }
        }
        const index = low - 1;
        if (index < 0) {
            return { index, start: 0, end: 0 };
        }
        const start = startAt(index);
        return { index, start, end: endAt(index, start) };
    }

    return { count, codeEnd, startAt, findEntry };
}

export function unwindFunctionLookup(elf: ReturnType<typeof readElf>, code: MappedSection) {
    const { count, codeEnd, startAt, findEntry } = createUnwindReader(elf, code);
    let isCallTarget: ((address: number) => boolean) | undefined;
    return (reference: CodeRange, patchSize = 0) => {
        let { index, start, end } = findEntry(reference.start);
        if (index < 0) {
            throw new Error("Phoenix host experiment reference has no function boundary.");
        }
        if (elf.machine === 0xb7 && reference.start >= end) {
            const limit = index + 1 < count ? Math.min(startAt(index + 1), codeEnd) : codeEnd;
            const recovered = arm64FunctionStart(code, Math.max(end, code.address), reference.start);
            if (recovered !== undefined && reference.end <= limit) {
                // A shrink-wrapped prologue can follow an early return inside a function.
                // Only trust it as an entry if a BL instruction calls it directly.
                isCallTarget ??= arm64CallTargetLookup(code);
                if (isCallTarget(recovered)) {
                    start = recovered;
                    end = limit;
                }
            }
        }
        if (start < code.address || end > codeEnd || reference.end > end || start + patchSize > end) {
            throw new Error("Phoenix host experiment reference is outside a patchable function.");
        }
        return { start, end };
    };
}

function isArm64Padding(insn: number) {
    return insn === 0xd503201f || insn === 0;
}

function arm64Reaches(words: DataView, entryOffset: number, targetOffset: number, limitOffset: number) {
    const pending = [entryOffset];
    const visited = new Set<number>();
    while (pending.length && visited.size < 16384) {
        const offset = pending.pop()!;
        if (offset === targetOffset) {
            return true;
        }
        if (offset < entryOffset || offset >= limitOffset || visited.has(offset)) {
            continue;
        }
        visited.add(offset);

        const insn = words.getUint32(offset, true);
        if (insn >>> 26 === 0x05) {
            pending.push(offset + ((insn << 6) >> 6) * 4);
        } else if ((insn & 0xff000010) >>> 0 === 0x54000000 || (insn & 0x7e000000) === 0x34000000) {
            pending.push(offset + 4, offset + ((insn << 8) >> 13) * 4);
        } else if ((insn & 0x7e000000) === 0x36000000) {
            pending.push(offset + 4, offset + ((insn << 13) >> 18) * 4);
        } else if (!isArm64Terminator(insn)) {
            pending.push(offset + 4);
        }
    }
    return false;
}

export function arm64FunctionLookup(elf: ReturnType<typeof readElf>, code: MappedSection) {
    const { count, codeEnd, startAt, findEntry } = createUnwindReader(elf, code);
    const words = view(code.bytes);
    let blTargets: Uint8Array | undefined;

    function getBlTargets() {
        if (blTargets) {
            return blTargets;
        }
        const bits = new Uint8Array(Math.ceil(code.bytes.length / 32));
        for (let offset = 0; offset <= words.byteLength - 4; offset += 4) {
            const insn = words.getUint32(offset, true);
            if (insn >>> 26 === 0x25) {
                const target = offset + ((insn << 6) >> 6) * 4;
                if (target >= 0 && target < code.bytes.length) {
                    const bit = target >>> 2;
                    bits[bit >>> 3] |= 1 << (bit & 7);
                }
            }
        }
        blTargets = bits;
        return bits;
    }

    function isFunctionBoundary(offset: number, gapStartOffset: number, bits: Uint8Array) {
        const bit = offset >>> 2;
        if ((bits[bit >>> 3] & (1 << (bit & 7))) === 0) {
            return false;
        }
        if (offset === gapStartOffset) {
            return true;
        }
        let prev = offset - 4;
        while (prev > gapStartOffset && isArm64Padding(words.getUint32(prev, true))) {
            prev -= 4;
        }
        return isArm64Terminator(words.getUint32(prev, true));
    }

    return (reference: CodeRange, patchSize = 0) => {
        const { index, start, end } = findEntry(reference.start);
        if (index >= 0 && start >= code.address && end <= codeEnd && reference.end <= end) {
            if (start + patchSize > end) {
                throw new Error("Phoenix host experiment reference is outside a patchable function.");
            }
            return { start, end };
        }

        // Android builds omit .eh_frame for some Rust functions; fall back to BL targets in the gap.
        const gapStart = index >= 0 ? Math.max(code.address, end) : code.address;
        const gapEnd = index + 1 < count ? Math.min(codeEnd, startAt(index + 1)) : codeEnd;
        if (reference.start < gapStart || reference.end > gapEnd) {
            throw new Error("Phoenix host experiment reference is outside a patchable function.");
        }

        const gapStartOffset = gapStart - code.address;
        const gapEndOffset = gapEnd - code.address;
        const refOffset = reference.start - code.address;
        const refEndOffset = reference.end - code.address;

        // Rust shrink-wrapping can leave the evaluator's cold entry after a `ret` with no
        // prologue of its own; prefer a real prologue when the reference sits inside one.
        const recovered = arm64FunctionStart(code, gapStart, reference.start);
        if (recovered !== undefined && recovered + patchSize <= gapEnd && reference.end <= gapEnd) {
            return { start: recovered, end: gapEnd };
        }

        const bits = getBlTargets();
        const minEntry = Math.max(gapStartOffset, refOffset - 0x10000);
        const maxEnd = Math.min(gapEndOffset, refEndOffset + 0x10000);

        for (let entryOffset = refOffset; entryOffset >= minEntry; entryOffset -= 4) {
            if (!isFunctionBoundary(entryOffset, gapStartOffset, bits)) {
                continue;
            }
            let functionEnd = maxEnd;
            for (let next = Math.max(entryOffset + 4, refEndOffset); next < maxEnd; next += 4) {
                if (isFunctionBoundary(next, gapStartOffset, bits)) {
                    functionEnd = next;
                    break;
                }
            }
            if (entryOffset + patchSize <= functionEnd && arm64Reaches(words, entryOffset, refOffset, functionEnd)) {
                return { start: code.address + entryOffset, end: code.address + functionEnd };
            }
        }
        throw new Error("Phoenix host experiment reference has no function boundary.");
    };
}
