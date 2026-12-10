import Foundation
import Compression

/// Just enough ZIP for ebooks: reading entries (EPUB, comics, Word files, zipped FictionBooks) and
/// writing small stored archives (the demo books).
struct ZipReader {
    struct Entry {
        var name: String
        var method: UInt16
        var compressedSize: Int
        var size: Int
        var localHeader: Int
        var isDirectory: Bool { name.hasSuffix("/") }
    }

    let data: Data
    private(set) var entries: [Entry] = []

    init?(url: URL) {
        guard let d = try? Data(contentsOf: url, options: .mappedIfSafe) else { return nil }
        self.init(data: d)
    }

    init?(data: Data) {
        self.data = data
        guard let end = Self.findEnd(data) else { return nil }
        let count = Int(data.u16(end + 10))
        var p = Int(data.u32(end + 16))
        for _ in 0..<count {
            guard p + 46 <= data.count, data.u32(p) == 0x0201_4b50 else { break }
            let method = data.u16(p + 10)
            let csize = Int(data.u32(p + 20))
            let size = Int(data.u32(p + 24))
            let nlen = Int(data.u16(p + 28))
            let xlen = Int(data.u16(p + 30))
            let clen = Int(data.u16(p + 32))
            let local = Int(data.u32(p + 42))
            guard p + 46 + nlen <= data.count else { break }
            let nameData = data.subdata(in: (p + 46)..<(p + 46 + nlen))
            let name = String(data: nameData, encoding: .utf8) ?? String(data: nameData, encoding: .isoLatin1) ?? ""
            entries.append(Entry(name: name, method: method, compressedSize: csize, size: size, localHeader: local))
            p += 46 + nlen + xlen + clen
        }
    }

    private static func findEnd(_ d: Data) -> Int? {
        guard d.count >= 22 else { return nil }
        var i = d.count - 22
        let stop = max(0, d.count - 22 - 65_535)
        while i >= stop {
            if d.u32(i) == 0x0605_4b50 { return i }
            i -= 1
        }
        return nil
    }

    func entry(_ name: String) -> Entry? { entries.first { $0.name == name } ?? entries.first { $0.name.caseInsensitiveCompare(name) == .orderedSame } }

    /// An entry's bytes (stored or deflated). Nil if it can't be read.
    func read(_ e: Entry) -> Data? {
        let h = e.localHeader
        guard h + 30 <= data.count, data.u32(h) == 0x0403_4b50 else { return nil }
        let start = h + 30 + Int(data.u16(h + 26)) + Int(data.u16(h + 28))
        guard start + e.compressedSize <= data.count else { return nil }
        let raw = data.subdata(in: start..<(start + e.compressedSize))
        switch e.method {
        case 0: return raw
        case 8: return Self.inflate(raw, size: e.size)
        default: return nil
        }
    }

    func read(_ name: String) -> Data? { entry(name).flatMap(read) }

    /// Raw DEFLATE (what ZIP uses): Apple's COMPRESSION_ZLIB is exactly that, without headers.
    static func inflate(_ src: Data, size: Int) -> Data? {
        guard size > 0 else { return Data() }
        guard !src.isEmpty else { return nil }
        var out = Data(count: size)
        let n = out.withUnsafeMutableBytes { dst in
            src.withUnsafeBytes { s in
                compression_decode_buffer(dst.bindMemory(to: UInt8.self).baseAddress!, size,
                                          s.bindMemory(to: UInt8.self).baseAddress!, src.count, nil, COMPRESSION_ZLIB)
            }
        }
        guard n > 0 else { return nil }
        if n < size { out.count = n }
        return out
    }
}

/// A ZIP with every file stored (no compression): small, simple, and what EPUB wants for its mimetype.
struct ZipWriter {
    private var body = Data()
    private var central = Data()
    private var count = 0

    mutating func add(_ name: String, _ content: Data) {
        let nameData = Data(name.utf8)
        let crc = CRC32.of(content)
        let offset = body.count
        var h = Data()
        h.le32(0x0403_4b50); h.le16(20); h.le16(0x0800); h.le16(0); h.le16(0); h.le16(0x21)
        h.le32(crc); h.le32(UInt32(content.count)); h.le32(UInt32(content.count))
        h.le16(UInt16(nameData.count)); h.le16(0)
        body.append(h); body.append(nameData); body.append(content)
        var c = Data()
        c.le32(0x0201_4b50); c.le16(20); c.le16(20); c.le16(0x0800); c.le16(0); c.le16(0); c.le16(0x21)
        c.le32(crc); c.le32(UInt32(content.count)); c.le32(UInt32(content.count))
        c.le16(UInt16(nameData.count)); c.le16(0); c.le16(0); c.le16(0); c.le16(0); c.le32(0); c.le32(UInt32(offset))
        central.append(c); central.append(nameData)
        count += 1
    }

    mutating func add(_ name: String, _ text: String) { add(name, Data(text.utf8)) }

    func finish() -> Data {
        var out = body
        let start = out.count
        out.append(central)
        var e = Data()
        e.le32(0x0605_4b50); e.le16(0); e.le16(0); e.le16(UInt16(count)); e.le16(UInt16(count))
        e.le32(UInt32(central.count)); e.le32(UInt32(start)); e.le16(0)
        out.append(e)
        return out
    }
}

enum CRC32 {
    private static let table: [UInt32] = (0..<256).map { i -> UInt32 in
        var c = UInt32(i)
        for _ in 0..<8 { c = (c & 1) != 0 ? 0xEDB8_8320 ^ (c >> 1) : c >> 1 }
        return c
    }

    static func of(_ d: Data) -> UInt32 {
        var c: UInt32 = 0xFFFF_FFFF
        for b in d { c = table[Int((c ^ UInt32(b)) & 0xff)] ^ (c >> 8) }
        return c ^ 0xFFFF_FFFF
    }
}

extension Data {
    func u16(_ o: Int) -> UInt16 {
        guard o >= 0, o + 2 <= count else { return 0 }
        return UInt16(self[startIndex + o]) | UInt16(self[startIndex + o + 1]) << 8
    }

    func u32(_ o: Int) -> UInt32 {
        guard o >= 0, o + 4 <= count else { return 0 }
        return UInt32(self[startIndex + o]) | UInt32(self[startIndex + o + 1]) << 8 | UInt32(self[startIndex + o + 2]) << 16 | UInt32(self[startIndex + o + 3]) << 24
    }

    /// Big-endian (the Palm/MOBI headers).
    func be16(_ o: Int) -> Int {
        guard o >= 0, o + 2 <= count else { return 0 }
        return Int(self[startIndex + o]) << 8 | Int(self[startIndex + o + 1])
    }

    func be32(_ o: Int) -> Int {
        guard o >= 0, o + 4 <= count else { return 0 }
        return Int(self[startIndex + o]) << 24 | Int(self[startIndex + o + 1]) << 16 | Int(self[startIndex + o + 2]) << 8 | Int(self[startIndex + o + 3])
    }

    mutating func le16(_ v: UInt16) { append(UInt8(v & 0xff)); append(UInt8(v >> 8)) }
    mutating func le32(_ v: UInt32) { for s in stride(from: 0, to: 32, by: 8) { append(UInt8((v >> UInt32(s)) & 0xff)) } }
}
