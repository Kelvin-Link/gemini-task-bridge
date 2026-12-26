import Foundation
import AppKit
import ApplicationServices

struct ConversationInfo: Codable {
    var id: String
    var title: String
    var description: String
    var selected: Bool
    var status: String
}

struct InspectResult: Codable {
    var running: Bool
    var trusted: Bool
    var frontmostApp: String?
    var windowCount: Int
    var windowTitle: String?
    var activeConversationId: String?
    var activeConversationStatus: String?
    var hasComposer: Bool
    var composerDescription: String?
    var composerFocused: Bool
    var composerTextLength: Int
    var attachedContext: String?
    var attachedFiles: [String]
    var uploadingFiles: [String]
    var isTaskMode: Bool
    var isAntigravityMode: Bool
    var hasModelSelector: Bool
    var selectedModel: String?
    var modelSelectorDescription: String?
    var hasMicButton: Bool
    var hasStopButton: Bool
    var planStatus: String?
    var needsApproval: Bool
    var approvalButtons: [String]
    var approvalReason: String?
    var approvalPrompt: String?
    var failedTurnErrorCount: Int
    var failedTurnError: String?
    var copyButtonCount: Int
    var recentConversations: [String]
    var sidebarConversations: [ConversationInfo]
    var latestResponsePreview: String?
}

struct SendResult: Codable {
    var ok: Bool
    var previousApp: String?
    var windowTitle: String?
    var conversationId: String?
    var taskModeEnsured: Bool
    var selectedModel: String?
    var modelAction: String?
    var attachedFolder: String?
    var folderAction: String?
    var attachedFiles: [String]
    var pastedLength: Int
    var submitted: Bool
    var submitMethod: String?
    var restoredFocusTo: String?
    var clipboardRestored: Bool? = nil
    var error: String?
}

struct SetModelResult: Codable {
    var ok: Bool
    var previousModel: String?
    var selectedModel: String?
    var action: String
    var error: String?
}

struct SwitchResult: Codable {
    var ok: Bool
    var conversationId: String
    var alreadySelected: Bool
    var selected: Bool
    var title: String?
    var description: String?
    var error: String?
}

struct ConversationsResult: Codable {
    var ok: Bool
    var running: Bool
    var trusted: Bool
    var sidebarOpen: Bool
    var activeConversationId: String?
    var conversations: [ConversationInfo]
    var error: String?
}

struct SaveImagesResult: Codable {
    var ok: Bool
    var conversationId: String?
    var outDir: String
    var cardCount: Int
    var savedFiles: [String]
    var restoredFocusTo: String?
    var error: String?
}

struct ApproveResult: Codable {
    var ok: Bool
    var conversationId: String?
    var decision: String
    var matchedButton: String?
    var availableButtons: [String]
    var approvalPrompt: String?
    var cleared: Bool
    var stillNeedsApproval: Bool
    var activatedApp: Bool
    var restoredFocusTo: String?
    var error: String?
}

func axString(_ elem: AXUIElement, _ attr: String) -> String? {
    var val: CFTypeRef?
    let err = AXUIElementCopyAttributeValue(elem, attr as CFString, &val)
    guard err == .success, let v = val else { return nil }
    if let s = v as? String { return s }
    if let n = v as? NSNumber { return n.stringValue }
    return nil
}

func axBool(_ elem: AXUIElement, _ attr: String) -> Bool {
    var val: CFTypeRef?
    let err = AXUIElementCopyAttributeValue(elem, attr as CFString, &val)
    guard err == .success, let n = val as? NSNumber else { return false }
    return n.boolValue
}

func axChildren(_ elem: AXUIElement) -> [AXUIElement] {
    var val: CFTypeRef?
    let err = AXUIElementCopyAttributeValue(elem, kAXChildrenAttribute as CFString, &val)
    guard err == .success, let arr = val as? [AXUIElement] else { return [] }
    return arr
}

func axParent(_ elem: AXUIElement) -> AXUIElement? {
    var val: CFTypeRef?
    let err = AXUIElementCopyAttributeValue(elem, kAXParentAttribute as CFString, &val)
    guard err == .success, let v = val else { return nil }
    return (v as! AXUIElement)
}

func axWindows(_ appElem: AXUIElement) -> [AXUIElement] {
    var val: CFTypeRef?
    let err = AXUIElementCopyAttributeValue(appElem, kAXWindowsAttribute as CFString, &val)
    guard err == .success, let arr = val as? [AXUIElement] else { return [] }
    return arr
}

func axSheets(_ elem: AXUIElement) -> [AXUIElement] {
    var val: CFTypeRef?
    let err = AXUIElementCopyAttributeValue(elem, "AXSheets" as CFString, &val)
    if err == .success, let arr = val as? [AXUIElement], !arr.isEmpty {
        return arr
    }
    return axChildren(elem).filter { axString($0, kAXRoleAttribute) == (kAXSheetRole as String) }
}

func findPanel(_ appElem: AXUIElement, ids: [String], titles: [String]) -> AXUIElement? {
    func matches(_ elem: AXUIElement) -> Bool {
        let id = axString(elem, kAXIdentifierAttribute) ?? ""
        let title = axString(elem, kAXTitleAttribute) ?? ""
        return (!id.isEmpty && ids.contains(id)) || (!title.isEmpty && titles.contains(title))
    }

    for w in axWindows(appElem) {
        if matches(w) { return w }
        for s in axSheets(w) {
            if matches(s) { return s }
        }
        for e in collectElements(w, maxDepth: 4) where axString(e, kAXRoleAttribute) == (kAXSheetRole as String) {
            if matches(e) { return e }
        }
    }
    return nil
}

func dismissPanel(_ panel: AXUIElement) {
    // Dismiss nested GoTo sheet if open before cancelling the file panel itself
    for s in axSheets(panel) {
        if let closeBtn = findButton(s, id: "CloseButton") ?? findButton(s, id: "CancelButton") {
            _ = AXUIElementPerformAction(closeBtn, kAXPressAction as CFString)
            usleep(150_000)
        }
    }
    if let cancel = findButton(panel, id: "CancelButton") {
        _ = AXUIElementPerformAction(cancel, kAXPressAction as CFString)
        usleep(250_000)
    } else {
        sendKey(keyCode: 53)
        usleep(250_000)
    }
}

func dismissStalePanels(_ appElem: AXUIElement) {
    for _ in 0..<3 {
        guard let stalePanel = findPanel(
            appElem,
            ids: ["open-panel", "save-panel"],
            titles: ["打开", "Open", "保存", "Save"]
        ) else { break }
        dismissPanel(stalePanel)
    }
}

func collectElements(_ root: AXUIElement, maxDepth: Int = 24, skipOutline: Bool = true) -> [AXUIElement] {
    var result: [AXUIElement] = []
    func dfs(_ node: AXUIElement, _ depth: Int) {
        if depth > maxDepth { return }
        if skipOutline, axString(node, kAXRoleAttribute) == (kAXOutlineRole as String) {
            return
        }
        result.append(node)
        for child in axChildren(node) {
            dfs(child, depth + 1)
        }
    }
    dfs(root, 0)
    return result
}

func findGeminiApp() -> NSRunningApplication? {
    if let byId = NSRunningApplication.runningApplications(withBundleIdentifier: "com.google.GeminiMacOS").first {
        return byId
    }
    return NSWorkspace.shared.runningApplications.first { $0.localizedName == "Gemini" }
}

func normalizePath(_ raw: String) -> String {
    let expanded = (raw as NSString).expandingTildeInPath
    return URL(fileURLWithPath: expanded).standardizedFileURL.path
}

func readRecentConversations(_ appElem: AXUIElement) -> [String] {
    var menuBarVal: CFTypeRef?
    guard AXUIElementCopyAttributeValue(appElem, kAXMenuBarAttribute as CFString, &menuBarVal) == .success,
          let menuBar = menuBarVal else { return [] }
    let items = axChildren(menuBar as! AXUIElement)
    var recent: [String] = []
    for item in items {
        let title = axString(item, kAXTitleAttribute) ?? ""
        if title == "对话" || title == "Conversations" || title == "Chat" {
            for sub in axChildren(item) {
                for mi in axChildren(sub) {
                    let name = axString(mi, kAXTitleAttribute) ?? ""
                    let cmd = axString(mi, "AXMenuItemCmdChar") ?? ""
                    if !name.isEmpty, cmd.count == 1, let c = cmd.first, c >= "1" && c <= "9" {
                        recent.append(name)
                    }
                }
            }
        }
    }
    return recent
}

func isMenuItemDisabled(_ elem: AXUIElement) -> Bool {
    var val: CFTypeRef?
    guard AXUIElementCopyAttributeValue(elem, kAXEnabledAttribute as CFString, &val) == .success,
          let n = val as? NSNumber else {
        return false
    }
    return !n.boolValue
}

func clickMenuItem(_ appElem: AXUIElement, menuNames: [String], itemNames: [String]) -> Bool {
    var menuBarVal: CFTypeRef?
    guard AXUIElementCopyAttributeValue(appElem, kAXMenuBarAttribute as CFString, &menuBarVal) == .success,
          let menuBar = menuBarVal else { return false }
    for item in axChildren(menuBar as! AXUIElement) {
        let title = axString(item, kAXTitleAttribute) ?? ""
        if menuNames.contains(title) {
            for sub in axChildren(item) {
                for mi in axChildren(sub) {
                    let name = axString(mi, kAXTitleAttribute) ?? ""
                    if itemNames.contains(name) {
                        if isMenuItemDisabled(mi) {
                            return false
                        }
                        let err = AXUIElementPerformAction(mi, kAXPressAction as CFString)
                        return err == .success
                    }
                }
            }
        }
    }
    return false
}

func sendKey(keyCode: CGKeyCode, flags: CGEventFlags = []) {
    guard let src = CGEventSource(stateID: .hidSystemState),
          let down = CGEvent(keyboardEventSource: src, virtualKey: keyCode, keyDown: true),
          let up = CGEvent(keyboardEventSource: src, virtualKey: keyCode, keyDown: false) else { return }
    down.flags = flags
    up.flags = flags
    down.post(tap: .cghidEventTap)
    usleep(30_000)
    up.post(tap: .cghidEventTap)
}

func parseModelSelectorDescription(_ raw: String?) -> String? {
    guard let raw = raw?.trimmingCharacters(in: .whitespacesAndNewlines), !raw.isEmpty else {
        return nil
    }
    let suffixes = [
        "，选择模型", ", 选择模型",
        ", select model", ", Select model",
        ", choose model", ", Choose model",
        "，切换模型", ", switch model", ", Switch model"
    ]
    for suffix in suffixes {
        if raw.lowercased().hasSuffix(suffix.lowercased()) {
            let name = String(raw.dropLast(suffix.count)).trimmingCharacters(in: .whitespacesAndNewlines)
            return name.isEmpty ? nil : name
        }
    }
    for sep in ["，", ","] {
        if let range = raw.range(of: sep) {
            let head = String(raw[..<range.lowerBound]).trimmingCharacters(in: .whitespacesAndNewlines)
            let tail = String(raw[range.upperBound...]).trimmingCharacters(in: .whitespacesAndNewlines)
            if !head.isEmpty && (tail.contains("模型") || tail.localizedCaseInsensitiveContains("model")) {
                return head
            }
        }
    }
    return raw
}

func readModelFromButton(_ btn: AXUIElement) -> (model: String?, rawDescription: String?) {
    var desc = axString(btn, kAXDescriptionAttribute)
    if (desc ?? "").isEmpty {
        var attrVal: CFTypeRef?
        if AXUIElementCopyAttributeValue(btn, "AXAttributedDescription" as CFString, &attrVal) == .success,
           let attrStr = attrVal as? NSAttributedString {
            desc = attrStr.string
        }
    }
    if (desc ?? "").isEmpty {
        desc = axString(btn, kAXTitleAttribute)
    }
    if let parsed = parseModelSelectorDescription(desc) {
        return (parsed, desc)
    }
    var namesRef: CFArray?
    if AXUIElementCopyActionNames(btn, &namesRef) == .success, let names = namesRef as? [String] {
        for name in names where name.hasPrefix("Name:") {
            let firstLine = name.components(separatedBy: "\n").first ?? name
            let model = String(firstLine.dropFirst("Name:".count)).trimmingCharacters(in: .whitespacesAndNewlines)
            if !model.isEmpty {
                return (model, desc)
            }
        }
    }
    return (nil, desc)
}

func readSelectedModel(_ win: AXUIElement) -> (model: String?, rawDescription: String?) {
    guard let btn = findButton(win, id: "tab_stop_model_selector") else {
        return (nil, nil)
    }
    return readModelFromButton(btn)
}

func matchesRequiredModel(_ actual: String?, expected: String) -> Bool {
    let exp = expected.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !exp.isEmpty, let act = actual?.trimmingCharacters(in: .whitespacesAndNewlines), !act.isEmpty else {
        return false
    }
    return act.caseInsensitiveCompare(exp) == .orderedSame
}

func waitForSelectedModel(_ win: AXUIElement, timeoutTicks: Int = 10) -> String? {
    for _ in 0..<timeoutTicks {
        if let m = readSelectedModel(win).model, !m.isEmpty {
            return m
        }
        usleep(100_000)
    }
    return readSelectedModel(win).model
}

func ensureModel(_ appElem: AXUIElement, _ win: AXUIElement, targetModel: String) -> (model: String?, action: String, error: String?) {
    let trimmedTarget = targetModel.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmedTarget.isEmpty else {
        return (readSelectedModel(win).model, "skipped", nil)
    }
    guard let initial = waitForSelectedModel(win) else {
        return (nil, "selector-missing", "Model selector not found in Gemini composer; cannot ensure model '\(trimmedTarget)'")
    }
    if matchesRequiredModel(initial, expected: trimmedTarget) {
        return (initial, "already-selected", nil)
    }

    var current = initial
    var seen: [String] = [initial]
    var seenLower: Set<String> = [initial.lowercased()]
    var wrappedAround = false

    func stepModel(forward: Bool) -> String? {
        let items = forward ? ["下一个模型", "Next Model"] : ["上一个模型", "Previous Model"]
        guard clickMenuItem(appElem, menuNames: ["编辑", "Edit"], itemNames: items) else {
            return nil
        }
        for _ in 0..<16 {
            usleep(50_000)
            if let updated = readSelectedModel(win).model,
               updated.caseInsensitiveCompare(current) != .orderedSame {
                return updated
            }
        }
        return nil
    }

    for _ in 0..<12 {
        guard let nextModel = stepModel(forward: true) else {
            break
        }
        current = nextModel
        if matchesRequiredModel(current, expected: trimmedTarget) {
            return (current, "switched", nil)
        }
        let lower = current.lowercased()
        if seenLower.contains(lower) {
            if lower == initial.lowercased() {
                wrappedAround = true
            }
            break
        }
        seen.append(current)
        seenLower.insert(lower)
    }

    if !wrappedAround {
        for _ in 0..<12 {
            guard let prevModel = stepModel(forward: false) else {
                break
            }
            current = prevModel
            if matchesRequiredModel(current, expected: trimmedTarget) {
                return (current, "switched", nil)
            }
            let lower = current.lowercased()
            if seenLower.contains(lower) {
                break
            }
            seen.append(current)
            seenLower.insert(lower)
        }
    }

    return (current, "not-found", "Target model '\(trimmedTarget)' not found (available: \(seen.joined(separator: ", ")))")
}

func setModelCommand(targetModel: String) -> SetModelResult {
    guard let app = findGeminiApp() else {
        return SetModelResult(ok: false, previousModel: nil, selectedModel: nil, action: "not-running", error: "Gemini.app is not running")
    }
    let appElem = AXUIElementCreateApplication(app.processIdentifier)
    guard let win = findMainWindow(appElem) else {
        return SetModelResult(ok: false, previousModel: nil, selectedModel: nil, action: "no-window", error: "No open Gemini window")
    }
    let prev = readSelectedModel(win).model
    let res = ensureModel(appElem, win, targetModel: targetModel)
    return SetModelResult(
        ok: res.error == nil,
        previousModel: prev,
        selectedModel: res.model,
        action: res.action,
        error: res.error
    )
}

func readAttachedFolder(_ win: AXUIElement) -> String? {
    var sawRemoveChip = false
    for e in collectElements(win) {
        guard axString(e, kAXRoleAttribute) == (kAXButtonRole as String) else { continue }
        let help = axString(e, kAXHelpAttribute) ?? ""
        if help.contains("移除此选择") || help.localizedCaseInsensitiveContains("Remove") {
            sawRemoveChip = true
        } else if sawRemoveChip && !help.isEmpty {
            return help
        } else {
            sawRemoveChip = false
        }
    }
    return nil
}

func isAttachmentChipHelp(_ help: String) -> Bool {
    guard !help.isEmpty else { return false }
    if help.contains("⌘") || help.contains("⇧") || help.contains("⌃") || help.contains("。") {
        return false
    }
    let ext = URL(fileURLWithPath: help).pathExtension
    return !ext.isEmpty && ext.count <= 10 && ext.allSatisfy { $0.isLetter || $0.isNumber }
}

func readAttachedFiles(_ win: AXUIElement, expectedNames: Set<String> = []) -> [String] {
    var out: [String] = []
    var sawRemoveChip = false
    for e in collectElements(win) {
        guard axString(e, kAXRoleAttribute) == (kAXButtonRole as String) else { continue }
        let id = axString(e, kAXIdentifierAttribute) ?? ""
        let desc = axString(e, kAXDescriptionAttribute) ?? ""
        let help = axString(e, kAXHelpAttribute) ?? ""
        if help.contains("移除此选择") || help.localizedCaseInsensitiveContains("Remove") {
            sawRemoveChip = true
            continue
        }
        let isFolderChip = sawRemoveChip && !help.isEmpty
        sawRemoveChip = false
        if isFolderChip { continue }

        if (desc == "Preview attachment"
            || desc == "预览附件"
            || desc.contains("附件")
            || desc.localizedCaseInsensitiveContains("attachment")) && !help.isEmpty {
            out.append(help)
        } else if id.isEmpty && (desc == "按钮" || desc.lowercased() == "button") && !help.isEmpty {
            if expectedNames.contains(help) || isAttachmentChipHelp(help) {
                out.append(help)
            }
        }
    }
    return out
}

func findButton(_ win: AXUIElement, id: String? = nil, desc: String? = nil, helpContains: String? = nil, title: String? = nil) -> AXUIElement? {
    for e in collectElements(win) {
        guard axString(e, kAXRoleAttribute) == (kAXButtonRole as String) else { continue }
        if let id = id, axString(e, kAXIdentifierAttribute) == id { return e }
        if let desc = desc, axString(e, kAXDescriptionAttribute) == desc { return e }
        if let title = title, axString(e, kAXTitleAttribute) == title { return e }
        if let sub = helpContains, (axString(e, kAXHelpAttribute) ?? "").contains(sub) { return e }
    }
    return nil
}

func findSendButton(_ win: AXUIElement) -> AXUIElement? {
    if let byId = findButton(win, id: "send_button") {
        return byId
    }
    return findButton(win, desc: "提交")
        ?? findButton(win, desc: "发送")
        ?? findButton(win, desc: "Send")
        ?? findButton(win, desc: "Submit")
        ?? findButton(win, helpContains: "发送")
        ?? findButton(win, helpContains: "Send")
}

func collectComposerElements(_ root: AXUIElement, maxDepth: Int = 10, maxCount: Int = 300) -> [AXUIElement] {
    var result: [AXUIElement] = []
    func walk(_ elem: AXUIElement, _ depth: Int) {
        if depth > maxDepth || result.count >= maxCount { return }
        let role = axString(elem, kAXRoleAttribute) ?? ""
        let subrole = axString(elem, kAXSubroleAttribute) ?? ""
        if role == (kAXRowRole as String) || subrole == "AXTableRow" { return }
        result.append(elem)
        for child in axChildren(elem) {
            walk(child, depth + 1)
        }
    }
    walk(root, 0)
    return result
}

func readUploadingAttachments(_ win: AXUIElement) -> [String] {
    guard let root = findComposerContainer(win) else { return [] }
    var uploading: [String] = []
    for e in collectComposerElements(root) {
        let role = axString(e, kAXRoleAttribute) ?? ""
        if role == "AXBusyIndicator" || role == (kAXProgressIndicatorRole as String) {
            let help = (axString(e, kAXHelpAttribute) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let desc = (axString(e, kAXDescriptionAttribute) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let label = !help.isEmpty ? help : (!desc.isEmpty ? desc : "attachment")
            uploading.append(label)
        }
    }
    return uploading
}

func findAttachmentRemoveAction(_ elem: AXUIElement) -> String? {
    var namesRef: CFArray?
    guard AXUIElementCopyActionNames(elem, &namesRef) == .success,
          let names = namesRef as? [String] else { return nil }
    for name in names {
        let lower = name.lowercased()
        if name.contains("移除附件") || lower.contains("remove attachment") || lower.contains("delete attachment") {
            return name
        }
    }
    return nil
}

func clearAttachedFiles(_ win: AXUIElement) -> Int {
    var removed = 0
    for _ in 0..<12 {
        guard let root = findComposerContainer(win) else { break }
        var target: (AXUIElement, String)? = nil
        for e in collectComposerElements(root) {
            guard axString(e, kAXRoleAttribute) == (kAXButtonRole as String) else { continue }
            if let act = findAttachmentRemoveAction(e) {
                target = (e, act)
                break
            }
        }
        guard let (chip, act) = target else { break }
        _ = AXUIElementPerformAction(chip, act as CFString)
        removed += 1
        usleep(200_000)
    }
    return removed
}

func pasteIntoComposer(
    app: NSRunningApplication,
    composer: AXUIElement,
    startNew: Bool,
    delayMs: UInt32,
    promptFromStdin: String?
) -> (pastedLen: Int, expectedNonEmpty: Bool, clipboardRestored: Bool) {
    var savedPasteboardItems: [[NSPasteboard.PasteboardType: Data]] = []
    var originalItemCount = 0
    var hadUncapturableItem = false
    var clipboardRestored = true
    let pb = NSPasteboard.general
    let manageClipboard = promptFromStdin != nil
    if let promptText = promptFromStdin {
        let existingItems = pb.pasteboardItems ?? []
        originalItemCount = existingItems.count
        for item in existingItems {
            var dict: [NSPasteboard.PasteboardType: Data] = [:]
            for t in item.types {
                if let d = item.data(forType: t) {
                    dict[t] = d
                }
            }
            if !dict.isEmpty {
                savedPasteboardItems.append(dict)
            } else {
                hadUncapturableItem = true
            }
        }
        pb.clearContents()
        pb.setString(promptText, forType: .string)
    }

    func restorePasteboardNow() {
        guard manageClipboard else { return }
        pb.clearContents()
        if originalItemCount == 0 {
            clipboardRestored = true
            return
        }
        if !savedPasteboardItems.isEmpty {
            let restoredItems: [NSPasteboardItem] = savedPasteboardItems.map { dict in
                let item = NSPasteboardItem()
                for (t, d) in dict { item.setData(d, forType: t) }
                return item
            }
            let wrote = pb.writeObjects(restoredItems)
            clipboardRestored = wrote && !hadUncapturableItem
        } else {
            clipboardRestored = false
        }
    }

    let expectedText = promptFromStdin ?? (pb.string(forType: .string) ?? "")
    // Ensure Gemini is frontmost right before sending global Cmd+A / Cmd+V in case user switched apps during file picking
    if NSWorkspace.shared.frontmostApplication?.processIdentifier != app.processIdentifier {
        app.activate(options: [.activateAllWindows])
        for _ in 0..<10 {
            usleep(50_000)
            if NSWorkspace.shared.frontmostApplication?.processIdentifier == app.processIdentifier { break }
        }
    }
    AXUIElementSetAttributeValue(composer, kAXFocusedAttribute as CFString, kCFBooleanTrue)
    usleep(120_000)

    if startNew {
        // Cmd+A (A = 0)
        sendKey(keyCode: 0, flags: [.maskCommand])
        usleep(40_000)
    }

    // Cmd+V (V = 9)
    sendKey(keyCode: 9, flags: [.maskCommand])
    usleep(delayMs * 1000)

    var pastedLen = (axString(composer, kAXValueAttribute) ?? "").count
    if pastedLen == 0 && !expectedText.isEmpty {
        AXUIElementSetAttributeValue(composer, kAXFocusedAttribute as CFString, kCFBooleanTrue)
        usleep(150_000)
        sendKey(keyCode: 9, flags: [.maskCommand])
        usleep(delayMs * 1000)
        pastedLen = (axString(composer, kAXValueAttribute) ?? "").count
    }

    restorePasteboardNow()
    return (pastedLen, !expectedText.isEmpty, clipboardRestored)
}

func isStopButtonPresent(_ win: AXUIElement) -> Bool {
    for e in collectElements(win) {
        guard axString(e, kAXRoleAttribute) == (kAXButtonRole as String) else { continue }
        let id = axString(e, kAXIdentifierAttribute) ?? ""
        let desc = axString(e, kAXDescriptionAttribute) ?? ""
        if id == "stop_button" || desc == "停止回答" || desc.localizedCaseInsensitiveContains("Stop") {
            return true
        }
    }
    return false
}

func isNewChatZeroState(_ win: AXUIElement) -> Bool {
    // A fresh/unsubmitted chat has no assistant reply copy-button and shows either a new-chat title,
    // the Task/Chat mode toggle, or no selected historical conversation in the sidebar.
    if findButton(win, id: "copy-button") != nil {
        return false
    }
    let title = (axString(win, kAXTitleAttribute) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    let isNewTitle = title.isEmpty
        || title == "Gemini"
        || title == "Gemini - 新对话"
        || title.localizedCaseInsensitiveCompare("Gemini - New Chat") == .orderedSame
        || title.localizedCaseInsensitiveCompare("Gemini - New Conversation") == .orderedSame
    if isNewTitle {
        return true
    }
    if findButton(win, id: "chat-input-mode-assign") != nil {
        return true
    }
    let selectedId = collectSidebarConversations(win, maxCount: 20).first(where: { $0.info.selected })?.info.id
    return selectedId == nil
}

func hasValidImageTrailer(_ filePath: String) -> Bool {
    let ext = URL(fileURLWithPath: filePath).pathExtension.lowercased()
    guard let fh = FileHandle(forReadingAtPath: filePath) else { return false }
    defer { try? fh.close() }
    let fileSize = fh.seekToEndOfFile()
    guard fileSize > 16 else { return false }
    let readLen = min(UInt64(16), fileSize)
    fh.seek(toFileOffset: fileSize - readLen)
    let tail = fh.readData(ofLength: Int(readLen))
    if ext == "jpg" || ext == "jpeg" {
        return tail.count >= 2 && tail[tail.count - 2] == 0xFF && tail[tail.count - 1] == 0xD9
    }
    if ext == "png" {
        let iend = Data([0x49, 0x45, 0x4E, 0x44])
        return tail.range(of: iend) != nil
    }
    return true
}

func isSubmissionConfirmed(
    _ win: AXUIElement,
    pastedLen: Int,
    hadAttachments: Bool,
    didAttemptSubmit: Bool,
    hadStopBeforeSubmit: Bool = false
) -> Bool {
    guard didAttemptSubmit else {
        return false
    }
    if !hadStopBeforeSubmit && isStopButtonPresent(win) {
        return true
    }
    guard let compNow = findComposer(win) else {
        return false
    }
    let remainingLen = (axString(compNow, kAXValueAttribute) ?? "").count
    if pastedLen > 0 && remainingLen == 0 {
        return true
    }
    if pastedLen == 0 && hadAttachments && readAttachedFiles(win).isEmpty {
        return true
    }
    return false
}

func normalizeConversationId(_ raw: String) -> String {
    let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    if trimmed.hasPrefix("sidebar.conversation.") {
        return trimmed
    }
    return "sidebar.conversation.\(trimmed)"
}

func classifySidebarDescription(_ desc: String) -> (title: String, status: String) {
    var working = desc.trimmingCharacters(in: .whitespacesAndNewlines)

    func unwrapQuotes(_ s: String) -> String {
        var t = s.trimmingCharacters(in: .whitespacesAndNewlines)
        if (t.hasPrefix("“") && t.hasSuffix("”")) || (t.hasPrefix("\"") && t.hasSuffix("\"")) {
            t = String(t.dropFirst().dropLast())
        }
        return t
    }

    func stripTrailingToken(_ text: String, tokens: [String]) -> (matched: Bool, rest: String) {
        let lower = text.lowercased()
        let seps = ["，", ", ", ",", " - "]
        for token in tokens {
            let tLower = token.lowercased()
            for sep in seps {
                let suffix = sep + tLower
                if lower.hasSuffix(suffix) {
                    let rest = String(text.dropLast(suffix.count)).trimmingCharacters(in: .whitespacesAndNewlines)
                    return (true, rest)
                }
            }
        }
        return (false, text)
    }

    // Strip non-status trailing metadata badges (pinned / unread) so status suffixes underneath are still recognized.
    let metaTokens = ["已固定", "pinned", "未读", "unread"]
    var detectedStatus: String? = nil

    let statusMatchers: [(status: String, tokens: [String])] = [
        ("needs-attention", [
            "需要注意", "需要输入内容", "需要回应", "需要你处理", "需要处理", "正在等待输入", "正在等待你输入", "等待输入",
            "needs attention", "needs input", "waiting for input", "waiting for your input"
        ]),
        ("working", ["进行中", "in progress"]),
        ("failed", ["失败", "failed"]),
        ("ready", ["准备就绪", "已就绪", "ready"]),
    ]

    for _ in 0..<4 {
        var progressed = false
        for matcher in statusMatchers {
            let res = stripTrailingToken(working, tokens: matcher.tokens)
            if res.matched {
                if detectedStatus == nil {
                    detectedStatus = matcher.status
                }
                working = res.rest
                progressed = true
                break
            }
        }
        if progressed { continue }
        let metaRes = stripTrailingToken(working, tokens: metaTokens)
        if metaRes.matched {
            working = metaRes.rest
            progressed = true
        }
        if !progressed { break }
    }

    if let status = detectedStatus {
        return (unwrapQuotes(working), status)
    }
    return (desc.trimmingCharacters(in: .whitespacesAndNewlines), "idle")
}

func normalizeApprovalLabel(_ raw: String) -> String {
    var s = raw
        .replacingOccurrences(of: "\u{2019}", with: "'")
        .replacingOccurrences(of: "\u{2018}", with: "'")
        .replacingOccurrences(of: "\r\n", with: " ")
        .replacingOccurrences(of: "\r", with: " ")
        .replacingOccurrences(of: "\n", with: " ")
        .replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
        .trimmingCharacters(in: .whitespacesAndNewlines)
    // Strip trailing shortcut annotations like " (Esc)" / "（Esc）" / "（Return）" / " (Enter)" / " (↩)" / ", Return" / "，Return"
    let suffixes = [
        " (Esc)", "（Esc）", ", Esc", "，Esc",
        " (Return)", "（Return）", ", Return", "，Return",
        " (Enter)", "（Enter）",
        " (⏎)", "（⏎）",
        " (↩)", "（↩）"
    ]
    var changed = true
    while changed {
        changed = false
        let lower = s.lowercased()
        for suffix in suffixes {
            if lower.hasSuffix(suffix.lowercased()) {
                s = String(s.dropLast(suffix.count)).trimmingCharacters(in: .whitespacesAndNewlines)
                changed = true
                break
            }
        }
    }
    return s.lowercased()
}

func isNeedsAttentionStatusText(_ raw: String?) -> Bool {
    guard let raw = raw?.trimmingCharacters(in: .whitespacesAndNewlines), !raw.isEmpty else {
        return false
    }
    let lower = normalizeApprovalLabel(raw)
    let keywords = [
        "需要注意", "需要输入", "需要回应", "需要你处理", "需要你协助", "等待输入", "等待你输入", "等待批准", "等待授权",
        "needs attention", "needs input", "waiting for input", "waiting for your input", "needs your help"
    ]
    return keywords.contains { lower.contains($0) }
}

func collectSidebarConversations(_ win: AXUIElement, maxCount: Int = 50) -> [(elem: AXUIElement, info: ConversationInfo)] {
    var result: [(elem: AXUIElement, info: ConversationInfo)] = []
    func dfs(_ node: AXUIElement, _ depth: Int) {
        if depth > 14 || result.count >= maxCount { return }
        let role = axString(node, kAXRoleAttribute) ?? ""
        if role == "AXWebArea" { return }
        if role == (kAXButtonRole as String) {
            let id = axString(node, kAXIdentifierAttribute) ?? ""
            if id.hasPrefix("sidebar.conversation.") {
                let desc = axString(node, kAXDescriptionAttribute) ?? ""
                let selected = axBool(node, kAXSelectedAttribute)
                let parsed = classifySidebarDescription(desc)
                result.append((
                    elem: node,
                    info: ConversationInfo(
                        id: id,
                        title: parsed.title,
                        description: desc,
                        selected: selected,
                        status: parsed.status
                    )
                ))
                return
            }
        }
        for child in axChildren(node) {
            dfs(child, depth + 1)
            if result.count >= maxCount { return }
        }
    }
    dfs(win, 0)
    return result
}

func ensureSidebarOpen(_ win: AXUIElement) -> Bool {
    if !collectSidebarConversations(win, maxCount: 1).isEmpty {
        return true
    }
    guard let toggleBtn = findButton(win, id: "sidebar_toggle") else {
        return false
    }
    _ = AXUIElementPerformAction(toggleBtn, kAXPressAction as CFString)
    for _ in 0..<12 {
        usleep(100_000)
        if !collectSidebarConversations(win, maxCount: 1).isEmpty {
            return true
        }
    }
    return false
}

struct ApprovalControl {
    var elem: AXUIElement
    var role: String
    var id: String
    var label: String
    var normLabel: String
    var help: String
    var kind: String // "explicit-allow" | "always-allow" | "allow" | "deny"
    var inSheet: Bool = false
}

func isElementExplicitlyDisabled(_ elem: AXUIElement) -> Bool {
    var val: CFTypeRef?
    guard AXUIElementCopyAttributeValue(elem, kAXEnabledAttribute as CFString, &val) == .success,
          let n = val as? NSNumber else {
        return false
    }
    return !n.boolValue
}

func isElementInvalidated(_ elem: AXUIElement) -> Bool {
    var ref: CFTypeRef?
    let err = AXUIElementCopyAttributeValue(elem, kAXRoleAttribute as CFString, &ref)
    return err == .invalidUIElement
}

func isElementInSheet(_ elem: AXUIElement) -> Bool {
    var cur = elem
    for _ in 0..<12 {
        let role = axString(cur, kAXRoleAttribute) ?? ""
        if role == (kAXSheetRole as String) { return true }
        if role == (kAXWindowRole as String) { return false }
        guard let parent = axParent(cur) else { break }
        cur = parent
    }
    return false
}

let kTopLevelContainerRoles: Set<String> = [
    kAXWindowRole as String,
    kAXSplitGroupRole as String,
    kAXScrollAreaRole as String,
    kAXApplicationRole as String
]

func scopedAncestors(of elem: AXUIElement, maxLevels: Int = 4) -> [AXUIElement] {
    var out: [AXUIElement] = []
    var cur = elem
    for _ in 0..<maxLevels {
        guard let parent = axParent(cur) else { break }
        let role = axString(parent, kAXRoleAttribute) ?? ""
        if kTopLevelContainerRoles.contains(role) { break }
        out.append(parent)
        cur = parent
    }
    return out
}

func sharesNearbyContainer(_ a: AXUIElement, _ b: AXUIElement, maxLevels: Int = 4) -> Bool {
    let ancA = scopedAncestors(of: a, maxLevels: maxLevels)
    let ancB = scopedAncestors(of: b, maxLevels: maxLevels)
    for pa in ancA {
        for pb in ancB {
            if CFEqual(pa, pb) { return true }
        }
    }
    return false
}

let kDestructiveDialogKeywords: [String] = [
    "删除对话", "删除此", "delete this chat", "delete chat",
    "确定要退出", "退出登录", "log out", "sign out",
    "清空", "清除所有", "clear all"
]

func isDestructiveDialogText(_ text: String?) -> Bool {
    guard let raw = text, !raw.isEmpty else { return false }
    let norm = normalizeApprovalLabel(raw)
    if kDestructiveDialogKeywords.contains(where: { norm.contains($0) }) {
        return true
    }
    if norm.range(of: "\\breset\\b", options: [.regularExpression, .caseInsensitive]) != nil {
        return true
    }
    return false
}

func extractApprovalCardPrompt(around elem: AXUIElement) -> String? {
    var cur = elem
    var bestTexts: [String] = []
    for _ in 0..<4 {
        guard let parent = axParent(cur) else { break }
        let pRole = axString(parent, kAXRoleAttribute) ?? ""
        if pRole == (kAXWindowRole as String) || pRole == (kAXSplitGroupRole as String) || pRole == (kAXScrollAreaRole as String) {
            break
        }
        let descendants = collectElements(parent, maxDepth: 6)
        if descendants.count > 80 { break }
        var texts: [String] = []
        var seen: Set<String> = []
        for d in descendants {
            let r = axString(d, kAXRoleAttribute) ?? ""
            var candidate = ""
            if r == (kAXHeadingRole as String) {
                candidate = (axString(d, kAXDescriptionAttribute) ?? axString(d, kAXTitleAttribute) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            } else if r == (kAXStaticTextRole as String) {
                candidate = (axString(d, kAXValueAttribute) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            }
            if candidate.isEmpty { continue }
            if candidate.hasPrefix("请审核你认为可能敏感") || candidate.hasPrefix("Review actions and info") { continue }
            if candidate == "正在等待输入" || candidate == "正在等待你输入" || candidate == "Waiting for input" || candidate == "Waiting for your input" { continue }
            if seen.insert(candidate).inserted {
                texts.append(candidate)
            }
        }
        if !texts.isEmpty {
            bestTexts = texts
            if texts.count >= 2 || pRole == (kAXSheetRole as String) {
                break
            }
        }
        cur = parent
    }
    guard !bestTexts.isEmpty else { return nil }
    let joined = bestTexts.prefix(5).joined(separator: " | ")
    return String(joined.prefix(320))
}

let kExplicitPermissionLabels: Set<String> = [
    "在此对话中允许", "允许一次", "仅允许一次", "允许此操作",
    "allow once", "allow for this chat", "allow in this chat",
    "allow in this conversation", "allow for this conversation",
    "allow this action"
]
let kPositiveApprovalLabels: Set<String> = [
    "允许", "批准", "同意", "确认", "确认执行", "继续",
    "allow", "approve", "confirm", "continue"
]
let kNegativeApprovalLabels: Set<String> = [
    "不允许", "拒绝", "取消", "暂不", "不用了",
    "don't allow", "do not allow", "deny", "decline", "cancel", "not now", "no thanks"
]
let kProgressWaitingLabels: Set<String> = [
    "需要输入内容", "正在等待输入", "正在等待你输入", "需要回应",
    "needs input", "waiting for input", "waiting for your input"
]
let kIgnoredApprovalChromeIds: Set<String> = [
    "send_button", "stop_button", "mic_button", "copy-button",
    "sidebar_toggle", "sidebar_header_search", "tab_stop_model_selector",
    "more_button", "omnichatOverviewButton", "thumb-up-unselected",
    "thumb-down-unselected", "thumb-up-selected", "thumb-down-selected",
    "codeModeSwitcherButton", "codeModeExitButton", "chat-input-mode-assign"
]

func classifyApprovalLabelAndHelp(rawLabel: String, help: String) -> (label: String, normLabel: String, kind: String)? {
    let normLabel = normalizeApprovalLabel(rawLabel)
    let normHelp = normalizeApprovalLabel(help)

    if normLabel == "始终允许" || normLabel == "always allow"
        || normHelp.contains("始终允许") || normHelp.contains("always allow") {
        let display = !rawLabel.isEmpty ? rawLabel : help
        return (display, normalizeApprovalLabel(display), "always-allow")
    }

    if !normLabel.isEmpty {
        if kExplicitPermissionLabels.contains(normLabel) {
            return (rawLabel, normLabel, "explicit-allow")
        }
        if kPositiveApprovalLabels.contains(normLabel) {
            return (rawLabel, normLabel, "allow")
        }
        if kNegativeApprovalLabels.contains(normLabel) {
            return (rawLabel, normLabel, "deny")
        }
    }

    if normHelp == "允许此操作" || normHelp == "allow this action" {
        let display = !rawLabel.isEmpty ? rawLabel : help
        return (display, normalizeApprovalLabel(display), "allow")
    }
    if normHelp == "不允许此操作" || normHelp == "don't allow this action" || normHelp == "do not allow this action" {
        let display = !rawLabel.isEmpty ? rawLabel : help
        return (display, normalizeApprovalLabel(display), "deny")
    }

    return nil
}

func classifyApprovalControl(_ elem: AXUIElement) -> (control: ApprovalControl?, progressWaiting: String?) {
    guard let role = axString(elem, kAXRoleAttribute) else { return (nil, nil) }
    guard role == (kAXButtonRole as String) || role == (kAXMenuButtonRole as String) || role == (kAXPopUpButtonRole as String) else {
        return (nil, nil)
    }
    if isElementExplicitlyDisabled(elem) {
        return (nil, nil)
    }
    let id = axString(elem, kAXIdentifierAttribute) ?? ""
    if kIgnoredApprovalChromeIds.contains(id) || id.hasPrefix("sidebar.conversation.") || id.hasPrefix("tab_stop_rich_image_card_") {
        return (nil, nil)
    }
    let title = axString(elem, kAXTitleAttribute) ?? ""
    let desc = axString(elem, kAXDescriptionAttribute) ?? ""
    let help = axString(elem, kAXHelpAttribute) ?? ""

    let rawLabel = !title.isEmpty ? title : (!desc.isEmpty && desc != "按钮" && desc.lowercased() != "button" ? desc : "")
    let normLabel = normalizeApprovalLabel(rawLabel)

    var progressWaiting: String? = nil
    if !normLabel.isEmpty && kProgressWaitingLabels.contains(normLabel) {
        progressWaiting = rawLabel
    }

    guard let classified = classifyApprovalLabelAndHelp(rawLabel: rawLabel, help: help) else {
        return (nil, progressWaiting)
    }
    return (
        ApprovalControl(
            elem: elem,
            role: role,
            id: id,
            label: classified.label,
            normLabel: classified.normLabel,
            help: help,
            kind: classified.kind,
            inSheet: isElementInSheet(elem)
        ),
        progressWaiting
    )
}

func filterValidApprovalControls(_ controls: [ApprovalControl]) -> (controls: [ApprovalControl], prompt: String?) {
    guard !controls.isEmpty else { return ([], nil) }
    var scoped: [ApprovalControl] = []
    for ctrl in controls {
        if ctrl.kind == "explicit-allow" || ctrl.kind == "always-allow" {
            scoped.append(ctrl)
        } else if ctrl.kind == "allow" {
            let paired = controls.contains { other in
                (other.kind == "deny" || other.kind == "explicit-allow" || other.kind == "always-allow")
                    && sharesNearbyContainer(ctrl.elem, other.elem)
            }
            if paired { scoped.append(ctrl) }
        } else if ctrl.kind == "deny" {
            let paired = controls.contains { other in
                (other.kind == "allow" || other.kind == "explicit-allow" || other.kind == "always-allow")
                    && sharesNearbyContainer(ctrl.elem, other.elem)
            }
            if paired { scoped.append(ctrl) }
        }
    }
    guard !scoped.isEmpty else { return ([], nil) }

    var safeControls: [ApprovalControl] = []
    var firstPrompt: String? = nil
    for ctrl in scoped {
        let prompt = extractApprovalCardPrompt(around: ctrl.elem)
        if isDestructiveDialogText(prompt) {
            continue
        }
        if firstPrompt == nil, let p = prompt {
            firstPrompt = p
        }
        safeControls.append(ctrl)
    }

    let hasExplicit = safeControls.contains { $0.kind == "explicit-allow" || $0.kind == "always-allow" }
    let hasAllow = safeControls.contains { $0.kind == "allow" }
    let hasDeny = safeControls.contains { $0.kind == "deny" }
    guard hasExplicit || (hasAllow && hasDeny) else {
        return ([], nil)
    }
    return (safeControls, firstPrompt)
}

func collectInspectableElements(_ appElem: AXUIElement, mainWin: AXUIElement) -> [AXUIElement] {
    var elems = collectElements(mainWin)
    for sheet in axSheets(mainWin) {
        let sid = axString(sheet, kAXIdentifierAttribute) ?? ""
        if sid == "open-panel" || sid == "save-panel" { continue }
        elems.append(contentsOf: collectElements(sheet, maxDepth: 12))
    }
    return elems
}

func inspect() -> InspectResult {
    let trusted = AXIsProcessTrusted()
    let frontmost = NSWorkspace.shared.frontmostApplication?.localizedName
    guard let app = findGeminiApp() else {
        return InspectResult(
            running: false, trusted: trusted, frontmostApp: frontmost,
            windowCount: 0, windowTitle: nil, activeConversationId: nil, activeConversationStatus: nil, hasComposer: false,
            composerDescription: nil, composerFocused: false, composerTextLength: 0,
            attachedContext: nil, attachedFiles: [], uploadingFiles: [], isTaskMode: false, isAntigravityMode: false,
            hasModelSelector: false, selectedModel: nil, modelSelectorDescription: nil, hasMicButton: false, hasStopButton: false,
            planStatus: nil, needsApproval: false, approvalButtons: [], approvalReason: nil, approvalPrompt: nil,
            failedTurnErrorCount: 0, failedTurnError: nil,
            copyButtonCount: 0, recentConversations: [], sidebarConversations: [],
            latestResponsePreview: nil
        )
    }

    let appElem = AXUIElementCreateApplication(app.processIdentifier)
    let wins = axWindows(appElem)
    var res = InspectResult(
        running: true, trusted: trusted, frontmostApp: frontmost,
        windowCount: wins.count, windowTitle: nil, activeConversationId: nil, activeConversationStatus: nil, hasComposer: false,
        composerDescription: nil, composerFocused: false, composerTextLength: 0,
        attachedContext: nil, attachedFiles: [], uploadingFiles: [], isTaskMode: false, isAntigravityMode: false,
        hasModelSelector: false, selectedModel: nil, modelSelectorDescription: nil, hasMicButton: false, hasStopButton: false,
        planStatus: nil, needsApproval: false, approvalButtons: [], approvalReason: nil, approvalPrompt: nil,
        failedTurnErrorCount: 0, failedTurnError: nil,
        copyButtonCount: 0, recentConversations: readRecentConversations(appElem),
        sidebarConversations: [], latestResponsePreview: nil
    )

    guard let win = findMainWindow(appElem) else {
        return res
    }
    res.windowTitle = axString(win, kAXTitleAttribute)
    let sidebarItems = collectSidebarConversations(win, maxCount: 30)
    res.sidebarConversations = sidebarItems.map { $0.info }
    if let activeConv = res.sidebarConversations.first(where: { $0.selected }) {
        res.activeConversationId = activeConv.id
        res.activeConversationStatus = activeConv.status
    }

    let elems = collectInspectableElements(appElem, mainWin: win)
    var sawRemoveChip = false
    var responseTexts: [String] = []

    var matchedControls: [ApprovalControl] = []
    var sawProgressWaitingButton: String? = nil
    var sawTrailingWaitingBanner: String? = nil
    var seenApprovalButtonSet: Set<String> = []

    for e in elems {
        guard let role = axString(e, kAXRoleAttribute) else { continue }
        let id = axString(e, kAXIdentifierAttribute) ?? ""
        let desc = axString(e, kAXDescriptionAttribute) ?? ""
        let help = axString(e, kAXHelpAttribute) ?? ""

        if role == "AXWebArea" && desc == "Antigravity" {
            res.isAntigravityMode = true
        } else if role == kAXTextAreaRole as String {
            if !res.hasComposer || help.localizedCaseInsensitiveContains("Gemini") {
                res.hasComposer = true
                res.composerDescription = desc
                res.composerFocused = axBool(e, kAXFocusedAttribute)
                res.composerTextLength = (axString(e, kAXValueAttribute) ?? "").count
                if desc == "分配任务" || desc.localizedCaseInsensitiveContains("Assign") {
                    res.isTaskMode = true
                }
            }
        } else if role == kAXButtonRole as String {
            if id == "tab_stop_model_selector" {
                res.hasModelSelector = true
                let modelInfo = readModelFromButton(e)
                res.selectedModel = modelInfo.model
                res.modelSelectorDescription = modelInfo.rawDescription
            }
            if id == "mic_button" { res.hasMicButton = true }
            if id == "stop_button" || desc == "停止回答" || desc.localizedCaseInsensitiveContains("Stop") {
                res.hasStopButton = true
            }
            if id == "copy-button" {
                res.copyButtonCount += 1
                // Reset trailing waiting banner & prior message-stream approval controls (preserving AXSheet controls)
                sawTrailingWaitingBanner = nil
                matchedControls.removeAll { !$0.inSheet }
            }
            if id == "chat-input-mode-assign" && axBool(e, kAXSelectedAttribute) {
                res.isTaskMode = true
            }
            if id == "codeModeSwitcherButton" && axBool(e, kAXSelectedAttribute) {
                res.isAntigravityMode = true
            }
            if id == "codeModeExitButton" || desc == "退出 Antigravity" || desc.localizedCaseInsensitiveContains("Exit Antigravity") {
                res.isAntigravityMode = true
            }

            if help.contains("移除此选择") || help.localizedCaseInsensitiveContains("Remove") {
                sawRemoveChip = true
            } else if sawRemoveChip && !help.isEmpty {
                res.attachedContext = help
                sawRemoveChip = false
            } else {
                sawRemoveChip = false
            }

            if help.contains("显示计划进度") || help.localizedCaseInsensitiveContains("plan progress") || help.localizedCaseInsensitiveContains("Show plan") {
                res.planStatus = desc.isEmpty ? "active" : desc
            }

            let cls = classifyApprovalControl(e)
            if let pw = cls.progressWaiting { sawProgressWaitingButton = pw }
            if let ctrl = cls.control, !matchedControls.contains(where: { CFEqual($0.elem, ctrl.elem) }) {
                matchedControls.append(ctrl)
            }
        } else if role == (kAXMenuButtonRole as String) || role == (kAXPopUpButtonRole as String) {
            let cls = classifyApprovalControl(e)
            if let pw = cls.progressWaiting { sawProgressWaitingButton = pw }
            if let ctrl = cls.control, !matchedControls.contains(where: { CFEqual($0.elem, ctrl.elem) }) {
                matchedControls.append(ctrl)
            }
        } else if role == kAXStaticTextRole as String {
            let val = (axString(e, kAXValueAttribute) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            if id == "chat.failedTurnErrorView" && !val.isEmpty {
                res.failedTurnErrorCount += 1
                res.failedTurnError = val
            }
            if !val.isEmpty && !val.contains(" · ") {
                let normVal = normalizeApprovalLabel(val)
                if kProgressWaitingLabels.contains(normVal)
                    || normVal.hasPrefix("gemini 需要你协助完成此步骤")
                    || normVal.hasPrefix("gemini 需要你在")
                    || normVal.hasPrefix("gemini needs your help with this step")
                    || normVal.hasPrefix("macos 权限对话框需要你处理")
                    || normVal.hasPrefix("macos permission dialog")
                    || normVal.hasPrefix("a macos permission dialog")
                    || normVal.hasPrefix("permission dialog needs your attention") {
                    sawTrailingWaitingBanner = val
                }
            }
            if val.count >= 20 && val.lowercased() != "info" {
                responseTexts.append(val)
            }
        }
    }

    let filtered = filterValidApprovalControls(matchedControls)
    let validControls = filtered.controls
    for ctrl in validControls {
        if seenApprovalButtonSet.insert(ctrl.label).inserted {
            res.approvalButtons.append(ctrl.label)
        }
    }
    let hasButtonPair = !validControls.isEmpty

    var reasons: [String] = []
    if res.activeConversationStatus == "needs-attention" {
        reasons.append("sidebar: needs-attention")
    }
    if hasButtonPair {
        reasons.append("buttons: \(res.approvalButtons.joined(separator: "/"))")
    }
    if isNeedsAttentionStatusText(res.planStatus) {
        reasons.append("plan: \(res.planStatus ?? "")")
    }
    if let prog = sawProgressWaitingButton {
        reasons.append("progress: \(prog)")
    }
    if let banner = sawTrailingWaitingBanner {
        reasons.append("waiting: \(banner)")
    }

    res.needsApproval = !reasons.isEmpty
    if !reasons.isEmpty {
        res.approvalReason = reasons.joined(separator: "; ")
    }
    if hasButtonPair {
        res.approvalPrompt = filtered.prompt
    }

    if let last = responseTexts.last {
        res.latestResponsePreview = String(last.prefix(240))
    }
    res.attachedFiles = readAttachedFiles(win)
    res.uploadingFiles = readUploadingAttachments(win)

    return res
}

func approvalPreferences(for decision: String) -> [String] {
    let mode = decision.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    switch mode {
    case "allow-chat", "chat", "conversation", "session":
        return [
            "在此对话中允许", "allow for this chat", "allow in this chat",
            "allow in this conversation", "allow for this conversation",
            "允许", "allow", "允许一次", "仅允许一次", "allow once", "批准", "approve", "继续", "continue", "确认执行", "确认", "confirm"
        ]
    case "allow-once", "once":
        return [
            "允许一次", "仅允许一次", "allow once",
            "允许", "allow", "在此对话中允许", "allow for this chat", "继续", "continue", "批准", "approve", "确认执行", "确认", "confirm"
        ]
    case "allow-always", "always":
        return [
            "始终允许", "always allow",
            "在此对话中允许", "allow for this chat", "允许", "allow"
        ]
    case "deny", "reject", "no":
        return [
            "拒绝", "不允许", "deny", "don't allow", "do not allow", "decline", "取消", "cancel", "暂不", "not now", "不用了", "no thanks"
        ]
    case "cancel":
        return [
            "取消", "cancel", "暂不", "not now", "不允许", "don't allow", "拒绝", "deny"
        ]
    default: // "allow" / "approve" / "yes" — intentionally avoids "always allow" unless explicitly requested
        return [
            "允许", "allow",
            "在此对话中允许", "allow for this chat", "allow in this chat", "allow in this conversation", "allow for this conversation",
            "允许一次", "仅允许一次", "allow once",
            "批准", "approve", "确认执行", "确认", "confirm", "继续", "continue", "同意", "允许此操作", "allow this action"
        ]
    }
}

func selectMenuItemIndex(titles: [String], decision: String, customLabel: String?) -> Int? {
    let normTitles = titles.map(normalizeApprovalLabel)
    if let raw = customLabel?.trimmingCharacters(in: .whitespacesAndNewlines), !raw.isEmpty {
        let target = normalizeApprovalLabel(raw)
        return normTitles.firstIndex(where: { $0 == target })
    }
    let preferences = approvalPreferences(for: decision)
    for pref in preferences {
        if let idx = normTitles.firstIndex(where: { $0 == pref }) {
            return idx
        }
    }
    return nil
}

func selectApprovalControl(
    _ controls: [ApprovalControl],
    decision: String,
    customLabel: String?
) -> ApprovalControl? {
    if let raw = customLabel?.trimmingCharacters(in: .whitespacesAndNewlines), !raw.isEmpty {
        let target = normalizeApprovalLabel(raw)
        if let exact = controls.first(where: { $0.normLabel == target }) {
            return exact
        }
        if let partial = controls.first(where: { $0.normLabel.contains(target) || $0.label.localizedCaseInsensitiveContains(raw) }) {
            return partial
        }
        return nil
    }

    let mode = decision.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    let allowsAlways = (mode == "allow-always" || mode == "always")
    let candidates = allowsAlways ? controls : controls.filter { $0.kind != "always-allow" }
    let preferences = approvalPreferences(for: mode)

    for pref in preferences {
        if let hit = candidates.first(where: { $0.normLabel == pref }) {
            return hit
        }
    }
    // Fallback by kind (still never picking "always-allow" unless explicitly requested)
    if mode == "deny" || mode == "reject" || mode == "no" || mode == "cancel" {
        return candidates.first(where: { $0.kind == "deny" })
    }
    if allowsAlways {
        return candidates.first(where: { $0.kind == "always-allow" }) ?? candidates.first(where: { $0.kind != "deny" })
    }
    return candidates.first(where: { $0.kind != "deny" && $0.kind != "always-allow" })
}

func approveCommand(
    decision: String,
    customLabel: String?,
    conversationId: String?,
    restoreFocus: Bool
) -> ApproveResult {
    let prevApp = NSWorkspace.shared.frontmostApplication
    let prevAppName = prevApp?.localizedName

    guard let app = findGeminiApp() else {
        return ApproveResult(
            ok: false, conversationId: conversationId, decision: decision,
            matchedButton: nil, availableButtons: [], approvalPrompt: nil,
            cleared: false, stillNeedsApproval: false, activatedApp: false, restoredFocusTo: nil,
            error: "Gemini.app is not running"
        )
    }

    var didSwitchConversation = false
    if let cid = conversationId, !cid.isEmpty {
        let sw = switchConversationCommand(rawId: cid)
        if !sw.ok {
            return ApproveResult(
                ok: false, conversationId: normalizeConversationId(cid), decision: decision,
                matchedButton: nil, availableButtons: [], approvalPrompt: nil,
                cleared: false, stillNeedsApproval: false, activatedApp: false, restoredFocusTo: nil,
                error: sw.error ?? "Failed to switch to conversation \(cid)"
            )
        }
        didSwitchConversation = true
    }

    let appElem = AXUIElementCreateApplication(app.processIdentifier)
    guard let win = findMainWindow(appElem) else {
        return ApproveResult(
            ok: false, conversationId: conversationId, decision: decision,
            matchedButton: nil, availableButtons: [], approvalPrompt: nil,
            cleared: false, stillNeedsApproval: false, activatedApp: false, restoredFocusTo: nil,
            error: "No open Gemini window"
        )
    }

    func scanControls() -> (controls: [ApprovalControl], prompt: String?, activeConvId: String?) {
        let elems = collectInspectableElements(appElem, mainWin: win)
        var ctrls: [ApprovalControl] = []
        for e in elems {
            let role = axString(e, kAXRoleAttribute) ?? ""
            let id = axString(e, kAXIdentifierAttribute) ?? ""
            if role == (kAXButtonRole as String) && id == "copy-button" {
                ctrls.removeAll { !$0.inSheet }
                continue
            }
            if let c = classifyApprovalControl(e).control,
               !ctrls.contains(where: { CFEqual($0.elem, c.elem) }) {
                ctrls.append(c)
            }
        }
        let filtered = filterValidApprovalControls(ctrls)
        let activeId = collectSidebarConversations(win, maxCount: 30).first(where: { $0.info.selected })?.info.id
        return (filtered.controls, filtered.prompt, activeId)
    }

    var initial = scanControls()
    if didSwitchConversation && initial.controls.isEmpty {
        for _ in 0..<8 {
            usleep(100_000)
            initial = scanControls()
            if !initial.controls.isEmpty { break }
        }
    }
    let availLabels = Array(NSOrderedSet(array: initial.controls.map { $0.label })) as? [String] ?? initial.controls.map { $0.label }
    let resolvedConvId = initial.activeConvId ?? conversationId

    guard let target = selectApprovalControl(initial.controls, decision: decision, customLabel: customLabel) else {
        let msg = initial.controls.isEmpty
            ? "No pending approval buttons found in active Gemini conversation"
            : "No approval button matched decision='\(decision)'\(customLabel != nil ? " label='\(customLabel!)'" : "") (available: \(availLabels.joined(separator: ", ")))"
        return ApproveResult(
            ok: false, conversationId: resolvedConvId, decision: decision,
            matchedButton: nil, availableButtons: availLabels, approvalPrompt: initial.prompt,
            cleared: false, stillNeedsApproval: !initial.controls.isEmpty, activatedApp: false, restoredFocusTo: nil,
            error: msg
        )
    }

    func pressControl(_ ctrl: ApprovalControl) {
        _ = AXUIElementPerformAction(ctrl.elem, kAXPressAction as CFString)
        // If pressing an AXMenuButton opened a menu, press exact decision-matched menu item
        if ctrl.role == (kAXMenuButtonRole as String) || ctrl.role == (kAXPopUpButtonRole as String) {
            usleep(150_000)
            let rawItems = collectElements(ctrl.elem, maxDepth: 6) + collectInspectableElements(appElem, mainWin: win)
            var menuItems: [AXUIElement] = []
            for item in rawItems {
                guard axString(item, kAXRoleAttribute) == (kAXMenuItemRole as String) else { continue }
                if isElementExplicitlyDisabled(item) { continue }
                if !menuItems.contains(where: { CFEqual($0, item) }) {
                    menuItems.append(item)
                }
            }
            if !menuItems.isEmpty {
                let titles = menuItems.map { axString($0, kAXTitleAttribute) ?? "" }
                if let idx = selectMenuItemIndex(titles: titles, decision: decision, customLabel: customLabel) {
                    _ = AXUIElementPerformAction(menuItems[idx], kAXPressAction as CFString)
                } else {
                    // Dismiss unmatched menu with Esc so it does not block subsequent UI
                    sendKey(keyCode: 53)
                }
            }
        }
    }

    func waitForClear(targetElem: AXUIElement, ticks: Int) -> (cleared: Bool, stillNeeds: Bool) {
        for _ in 0..<ticks {
            usleep(150_000)
            if isElementInvalidated(targetElem) {
                let after = inspect()
                return (true, after.needsApproval)
            }
            let after = inspect()
            let sameButtonsStillThere = after.approvalButtons == availLabels && after.approvalPrompt == initial.prompt
            if !after.needsApproval || !sameButtonsStillThere {
                return (true, after.needsApproval)
            }
        }
        if isElementInvalidated(targetElem) {
            let finalCheck = inspect()
            return (true, finalCheck.needsApproval)
        }
        let finalCheck = inspect()
        return (!finalCheck.needsApproval, finalCheck.needsApproval)
    }

    // Attempt 1: background AXPress without stealing focus
    var activatedApp = false
    var restored: String? = nil
    pressControl(target)
    var check = waitForClear(targetElem: target.elem, ticks: 6)

    // Attempt 2: if SwiftUI ignored background AXPress, briefly activate Gemini, re-scan, press, and restore focus
    if !check.cleared {
        activatedApp = true
        app.activate(options: [.activateAllWindows])
        _ = AXUIElementPerformAction(win, kAXRaiseAction as CFString)
        usleep(250_000)
        let retryScan = scanControls()
        if let retryTarget = selectApprovalControl(retryScan.controls, decision: decision, customLabel: customLabel) {
            pressControl(retryTarget)
            check = waitForClear(targetElem: retryTarget.elem, ticks: 10)
        } else {
            let after = inspect()
            check = (!after.needsApproval, after.needsApproval)
        }
        if restoreFocus, let prev = prevApp, prev.processIdentifier != app.processIdentifier {
            prev.activate(options: [])
            restored = prevAppName
        }
    }

    return ApproveResult(
        ok: check.cleared,
        conversationId: resolvedConvId,
        decision: decision,
        matchedButton: target.label,
        availableButtons: availLabels,
        approvalPrompt: initial.prompt,
        cleared: check.cleared,
        stillNeedsApproval: check.stillNeeds,
        activatedApp: activatedApp,
        restoredFocusTo: restored,
        error: check.cleared ? nil : "Pressed '\(target.label)' but approval card did not clear"
    )
}

func runSelfTests() -> [String: Any] {
    var passed = 0
    var failures: [String] = []

    func expect(_ condition: Bool, _ name: String) {
        if condition {
            passed += 1
        } else {
            failures.append(name)
        }
    }

    // 1. classifySidebarDescription
    let s1 = classifySidebarDescription("“Fix bug”，需要注意，已固定")
    expect(s1.title == "Fix bug" && s1.status == "needs-attention", "sidebar: zh needs-attention + pinned")
    let s2 = classifySidebarDescription("\"Deploy\", Needs attention, Unread")
    expect(s2.title == "Deploy" && s2.status == "needs-attention", "sidebar: en needs-attention + unread")
    let s3 = classifySidebarDescription("Task A，进行中")
    expect(s3.title == "Task A" && s3.status == "working", "sidebar: zh working")
    let s4 = classifySidebarDescription("Task B, Ready")
    expect(s4.title == "Task B" && s4.status == "ready", "sidebar: en ready")
    let s5 = classifySidebarDescription("Plain chat")
    expect(s5.title == "Plain chat" && s5.status == "idle", "sidebar: idle fallback")

    // 2. normalizeApprovalLabel (quotes, whitespace, shortcut suffixes)
    expect(normalizeApprovalLabel("Don\u{2019}t allow (Esc)") == "don't allow", "norm: curly quote + (Esc)")
    expect(normalizeApprovalLabel("允许（Return）") == "允许", "norm: fullwidth Return")
    expect(normalizeApprovalLabel("允许（⏎）") == "允许", "norm: fullwidth return symbol")
    expect(normalizeApprovalLabel("Allow (Enter)") == "allow", "norm: (Enter)")
    expect(normalizeApprovalLabel("允许（Enter）") == "允许", "norm: fullwidth Enter")
    expect(normalizeApprovalLabel("Allow (↩)") == "allow", "norm: (↩)")
    expect(normalizeApprovalLabel("允许（↩）") == "允许", "norm: fullwidth ↩")
    expect(normalizeApprovalLabel("Confirm, Return") == "confirm", "norm: comma Return")
    expect(normalizeApprovalLabel("确认，Return") == "确认", "norm: zh comma Return")
    expect(normalizeApprovalLabel("Allow\r\n  for   this\nchat") == "allow for this chat", "norm: crlf + multi-space")

    // 3. Destructive dialog interception
    expect(isDestructiveDialogText("确定要删除对话吗？"), "destructive: 删除对话")
    expect(isDestructiveDialogText("删除此聊天记录"), "destructive: 删除此")
    expect(isDestructiveDialogText("Delete this chat? This cannot be undone."), "destructive: Delete this chat")
    expect(isDestructiveDialogText("Delete chat"), "destructive: Delete chat")
    expect(isDestructiveDialogText("确定要退出登录吗？"), "destructive: 退出登录")
    expect(isDestructiveDialogText("Sign out of Gemini?"), "destructive: Sign out")
    expect(isDestructiveDialogText("Log out"), "destructive: Log out")
    expect(isDestructiveDialogText("清空所有历史记录"), "destructive: 清空")
    expect(isDestructiveDialogText("Clear all data"), "destructive: Clear all")
    expect(isDestructiveDialogText("Reset workspace settings?"), "destructive: Reset")
    expect(!isDestructiveDialogText("运行命令 | npm test"), "non-destructive: npm test")
    expect(!isDestructiveDialogText("Allow Gemini to run preset script"), "non-destructive: preset not reset")

    // 4. always-allow isolation & English normHelp
    let cAlwaysZh = classifyApprovalLabelAndHelp(rawLabel: "始终允许", help: "")
    expect(cAlwaysZh?.kind == "always-allow", "classify: 始终允许 -> always-allow")
    let cAlwaysHelp = classifyApprovalLabelAndHelp(rawLabel: "Always allow Gemini to run bash", help: "Always allow Gemini to run bash")
    expect(cAlwaysHelp?.kind == "always-allow", "classify: normHelp always allow -> always-allow")
    let cHelpAllowEn = classifyApprovalLabelAndHelp(rawLabel: "", help: "Allow this action")
    expect(cHelpAllowEn?.kind == "allow", "classify: en normHelp allow")
    let cHelpDenyEn = classifyApprovalLabelAndHelp(rawLabel: "", help: "Don't allow this action")
    expect(cHelpDenyEn?.kind == "deny", "classify: en normHelp deny")

    let dummyElem = AXUIElementCreateSystemWide()
    let onlyAlways = [
        ApprovalControl(elem: dummyElem, role: kAXButtonRole as String, id: "", label: "始终允许", normLabel: "始终允许", help: "始终允许", kind: "always-allow"),
        ApprovalControl(elem: dummyElem, role: kAXButtonRole as String, id: "", label: "Always allow Gemini", normLabel: "always allow gemini", help: "always allow gemini", kind: "always-allow"),
        ApprovalControl(elem: dummyElem, role: kAXButtonRole as String, id: "", label: "拒绝", normLabel: "拒绝", help: "", kind: "deny")
    ]
    expect(selectApprovalControl(onlyAlways, decision: "allow-chat", customLabel: nil) == nil, "select: allow-chat never picks always-allow")
    expect(selectApprovalControl(onlyAlways, decision: "allow", customLabel: nil) == nil, "select: allow never picks always-allow")
    expect(selectApprovalControl(onlyAlways, decision: "allow-always", customLabel: nil)?.kind == "always-allow", "select: allow-always picks always-allow")

    // 5. Menu item exact matching (prevent 不允许.contains(允许) and 始终允许)
    let zhMenu = ["不允许", "始终允许", "在此对话中允许"]
    expect(selectMenuItemIndex(titles: zhMenu, decision: "allow-chat", customLabel: nil) == 2, "menu: allow-chat picks 在此对话中允许 over 不允许/始终允许")
    let zhMenuDenyAndAlways = ["不允许", "始终允许"]
    expect(selectMenuItemIndex(titles: zhMenuDenyAndAlways, decision: "allow-chat", customLabel: nil) == nil, "menu: allow-chat rejects 不允许 & 始终允许")
    let enMenu = ["Don't allow", "Always allow", "Allow for this chat"]
    expect(selectMenuItemIndex(titles: enMenu, decision: "allow-chat", customLabel: nil) == 2, "menu: en allow-chat picks Allow for this chat")
    let enMenuDenyOnly = ["Don't allow", "Always allow"]
    expect(selectMenuItemIndex(titles: enMenuDenyOnly, decision: "allow", customLabel: nil) == nil, "menu: en allow rejects Don't allow & Always allow")

    return [
        "ok": failures.isEmpty,
        "passed": passed,
        "failed": failures.count,
        "failures": failures
    ]
}

func findMainWindow(_ appElem: AXUIElement) -> AXUIElement? {
    let wins = axWindows(appElem).filter { w in
        let role = axString(w, kAXRoleAttribute) ?? ""
        let id = axString(w, kAXIdentifierAttribute) ?? ""
        return role == (kAXWindowRole as String) && id != "open-panel" && id != "save-panel"
    }
    if let std = wins.first(where: { axString($0, kAXSubroleAttribute) == (kAXStandardWindowSubrole as String) }) {
        return std
    }
    if let titled = wins.first(where: { (axString($0, kAXTitleAttribute) ?? "").contains("Gemini") }) {
        return titled
    }
    return wins.first
}
func findComposer(_ win: AXUIElement) -> AXUIElement? {
    let elems = collectElements(win)
    var fallback: AXUIElement? = nil
    for e in elems {
        if axString(e, kAXRoleAttribute) == (kAXTextAreaRole as String) {
            let help = axString(e, kAXHelpAttribute) ?? ""
            if help.localizedCaseInsensitiveContains("Gemini") { return e }
            if fallback == nil { fallback = e }
        }
    }
    return fallback
}

func exitAntigravityIfActive(_ appElem: AXUIElement, _ win: inout AXUIElement) -> Bool {
    var exited = false
    if let exitBtn = findButton(win, id: "codeModeExitButton")
        ?? findButton(win, desc: "退出 Antigravity")
        ?? findButton(win, desc: "Exit Antigravity") {
        _ = AXUIElementPerformAction(exitBtn, kAXPressAction as CFString)
        usleep(600_000)
        exited = true
    } else if let agBtn = findButton(win, id: "codeModeSwitcherButton"), axBool(agBtn, kAXSelectedAttribute) {
        _ = AXUIElementPerformAction(agBtn, kAXPressAction as CFString)
        usleep(600_000)
        exited = true
    }
    if exited, let updated = findMainWindow(appElem) {
        win = updated
    }
    return exited
}

func ensureTaskMode(_ appElem: AXUIElement, _ win: inout AXUIElement) -> Bool {
    let exited = exitAntigravityIfActive(appElem, &win)
    // Wait briefly for native SwiftUI composer & mode toggle to mount after exiting Antigravity
    var assignBtn: AXUIElement? = nil
    for _ in 0..<10 {
        assignBtn = findButton(win, id: "chat-input-mode-assign")
        if assignBtn != nil { break }
        if findComposer(win) != nil { break }
        usleep(100_000)
    }
    if let btn = assignBtn {
        if !axBool(btn, kAXSelectedAttribute) {
            _ = AXUIElementPerformAction(btn, kAXPressAction as CFString)
            usleep(300_000)
        }
        return axBool(btn, kAXSelectedAttribute)
    }
    return exited
}

func findPathTextField(in panel: AXUIElement) -> AXUIElement? {
    for s in axSheets(panel) {
        if let pf = collectElements(s, maxDepth: 6).first(where: { axString($0, kAXIdentifierAttribute) == "PathTextField" }) {
            return pf
        }
    }
    return collectElements(panel, maxDepth: 8).first(where: { axString($0, kAXIdentifierAttribute) == "PathTextField" })
}

func navigatePanelToPath(panel: AXUIElement, targetPath: String) -> (ok: Bool, action: String, error: String?) {
    if axString(panel, kAXRoleAttribute) == (kAXWindowRole as String) {
        _ = AXUIElementPerformAction(panel, kAXRaiseAction as CFString)
    }
    usleep(150_000)

    var pathField = findPathTextField(in: panel)
    if pathField == nil {
        // Shift+Cmd+G (G = keyCode 5) to open GoTo sheet
        sendKey(keyCode: 5, flags: [.maskCommand, .maskShift])
        for _ in 0..<25 {
            usleep(100_000)
            if let pf = findPathTextField(in: panel) {
                pathField = pf
                break
            }
        }
    }
    guard let field = pathField else {
        dismissPanel(panel)
        return (false, "goto-field-missing", "GoTo PathTextField did not appear in panel")
    }

    AXUIElementSetAttributeValue(field, kAXFocusedAttribute as CFString, kCFBooleanTrue)
    AXUIElementSetAttributeValue(field, kAXValueAttribute as CFString, targetPath as CFString)
    usleep(200_000)
    // Return (36) confirms GoTo navigation
    sendKey(keyCode: 36)

    var gotoClosed = false
    for attempt in 0..<20 {
        usleep(100_000)
        if findPathTextField(in: panel) == nil {
            gotoClosed = true
            break
        }
        // If an autocomplete popover swallowed the first Return, send Return once more
        if attempt == 7 {
            sendKey(keyCode: 36)
        }
    }
    if !gotoClosed {
        dismissPanel(panel)
        return (false, "goto-stuck", "GoTo sheet did not close after entering path: \(targetPath)")
    }
    usleep(250_000)
    return (true, "navigated", nil)
}

func selectPathInOpenPanel(appElem: AXUIElement, targetPath: String, contextLabel: String) -> (ok: Bool, action: String, error: String?) {
    // Wait for NSOpenPanel (either top-level AXWindow or AXSheet attached to Gemini window)
    var openPanel: AXUIElement? = nil
    for _ in 0..<35 {
        usleep(100_000)
        if let p = findPanel(appElem, ids: ["open-panel"], titles: ["打开", "Open"]) {
            openPanel = p
            break
        }
    }
    guard let panel = openPanel else {
        return (false, "open-panel-timeout", "NSOpenPanel did not appear for \(contextLabel)")
    }

    let nav = navigatePanelToPath(panel: panel, targetPath: targetPath)
    if !nav.ok {
        return nav
    }

    if let okBtn = findButton(panel, id: "OKButton") {
        _ = AXUIElementPerformAction(okBtn, kAXPressAction as CFString)
    } else {
        sendKey(keyCode: 36)
    }

    for _ in 0..<20 {
        usleep(100_000)
        if findPanel(appElem, ids: ["open-panel"], titles: ["打开", "Open"]) == nil {
            break
        }
    }
    return (true, "selected", nil)
}

func attachFileToComposer(appElem: AXUIElement, win: AXUIElement, filePath: String) -> (attached: [String], error: String?) {
    let targetPath = normalizePath(filePath)
    guard FileManager.default.fileExists(atPath: targetPath) else {
        return (readAttachedFiles(win), "Attachment file not found: \(targetPath)")
    }
    let targetName = URL(fileURLWithPath: targetPath).lastPathComponent
    let beforeFiles = readAttachedFiles(win)

    guard let attachBtn = findButton(win, helpContains: "添加文件和工具")
            ?? findButton(win, desc: "附加")
            ?? findButton(win, helpContains: "Add files")
            ?? findButton(win, desc: "Attach") else {
        return (beforeFiles, "Attach button (⌘U) not found in Gemini composer")
    }

    _ = AXUIElementPerformAction(attachBtn, kAXPressAction as CFString)

    var fileItem: AXUIElement? = nil
    for _ in 0..<15 {
        usleep(100_000)
        for e in collectElements(win) {
            guard axString(e, kAXRoleAttribute) == (kAXMenuItemRole as String) else { continue }
            let title = axString(e, kAXTitleAttribute) ?? ""
            if title == "文件" || title == "Files" || title.localizedCaseInsensitiveContains("Upload") || title.localizedCaseInsensitiveContains("Choose file") {
                fileItem = e
                break
            }
        }
        if fileItem != nil { break }
    }

    guard let mi = fileItem else {
        sendKey(keyCode: 53) // Escape
        return (beforeFiles, "Could not locate '文件 / Files' item in attach menu")
    }

    _ = AXUIElementPerformAction(mi, kAXPressAction as CFString)
    let panelRes = selectPathInOpenPanel(appElem: appElem, targetPath: targetPath, contextLabel: "file attachment \(targetName)")
    if !panelRes.ok {
        return (readAttachedFiles(win), panelRes.error)
    }

    for _ in 0..<40 {
        usleep(150_000)
        let current = readAttachedFiles(win, expectedNames: [targetName])
        if current.count > beforeFiles.count && current.contains(targetName) {
            return (current, nil)
        }
    }

    let finalFiles = readAttachedFiles(win, expectedNames: [targetName])
    if finalFiles.contains(targetName) {
        return (finalFiles, nil)
    }
    return (finalFiles, "File \(targetName) was selected in NSOpenPanel but attachment chip did not appear")
}

func ensureFolderAttached(appElem: AXUIElement, win: AXUIElement, workspacePath: String, trustFolder: Bool) -> (attached: String?, action: String, error: String?) {
    let targetPath = normalizePath(workspacePath)
    var isDir: ObjCBool = false
    guard FileManager.default.fileExists(atPath: targetPath, isDirectory: &isDir), isDir.boolValue else {
        return (readAttachedFolder(win), "workspace-not-found", "Workspace directory not found: \(targetPath)")
    }
    let targetName = URL(fileURLWithPath: targetPath).lastPathComponent

    if let current = readAttachedFolder(win) {
        if current == targetName {
            return (current, "already-attached", nil)
        }
        // Remove mismatched chip before attaching the target workspace
        if let removeBtn = findButton(win, helpContains: "移除此选择") ?? findButton(win, helpContains: "Remove") {
            _ = AXUIElementPerformAction(removeBtn, kAXPressAction as CFString)
            usleep(250_000)
        }
    }

    var folderBtn: AXUIElement? = nil
    for _ in 0..<15 {
        folderBtn = findButton(win, desc: "文件夹")
            ?? findButton(win, helpContains: "文件夹")
            ?? findButton(win, desc: "Folders")
            ?? findButton(win, helpContains: "Folder")
        if folderBtn != nil { break }
        usleep(100_000)
    }
    guard let triggerBtn = folderBtn else {
        return (readAttachedFolder(win), "folder-button-missing", nil)
    }

    _ = AXUIElementPerformAction(triggerBtn, kAXPressAction as CFString)

    var addNewItem: AXUIElement? = nil
    for _ in 0..<15 {
        usleep(100_000)
        var sawMenuItems = false
        for e in collectElements(win) {
            guard axString(e, kAXRoleAttribute) == (kAXMenuItemRole as String) else { continue }
            sawMenuItems = true
            let id = axString(e, kAXIdentifierAttribute) ?? ""
            let title = axString(e, kAXTitleAttribute) ?? ""
            let val = axString(e, kAXValueAttribute) ?? ""
            if id == "performAction" || title.contains("添加新文件夹") || title.localizedCaseInsensitiveContains("Add folder") {
                addNewItem = e
                continue
            }
            if !val.isEmpty && normalizePath(val) == targetPath {
                _ = AXUIElementPerformAction(e, kAXPressAction as CFString)
                for _ in 0..<10 {
                    usleep(100_000)
                    if let attached = readAttachedFolder(win), attached == targetName {
                        return (attached, "selected-existing", nil)
                    }
                }
                return (readAttachedFolder(win), "selected-existing", nil)
            }
        }
        if addNewItem != nil || sawMenuItems {
            break
        }
    }

    guard let addItem = addNewItem else {
        // Dismiss menu if nothing matched
        sendKey(keyCode: 53) // Escape
        return (readAttachedFolder(win), "add-item-missing", "Could not locate folder in menu or Add New Folder item")
    }

    _ = AXUIElementPerformAction(addItem, kAXPressAction as CFString)

    let panelRes = selectPathInOpenPanel(appElem: appElem, targetPath: targetPath, contextLabel: "Add New Folder")
    if !panelRes.ok {
        return (readAttachedFolder(win), panelRes.action, panelRes.error)
    }

    // Wait for folder chip or folder-permission AXSheet
    for _ in 0..<25 {
        usleep(150_000)
        if let attached = readAttachedFolder(win), attached == targetName {
            return (attached, "added-new", nil)
        }
        let candidateSheets = axSheets(win) + collectElements(win, maxDepth: 10).filter {
            axString($0, kAXRoleAttribute) == (kAXSheetRole as String)
        }
        for sheet in candidateSheets {
            let sid = axString(sheet, kAXIdentifierAttribute) ?? ""
            if sid == "open-panel" || sid == "save-panel" { continue }
            if let allowBtn = findButton(sheet, id: "action-button-1")
                ?? findButton(sheet, desc: "允许")
                ?? findButton(sheet, title: "允许")
                ?? findButton(sheet, desc: "Allow")
                ?? findButton(sheet, title: "Allow") {
                if trustFolder {
                    _ = AXUIElementPerformAction(allowBtn, kAXPressAction as CFString)
                    for _ in 0..<15 {
                        usleep(150_000)
                        if let attached = readAttachedFolder(win), attached == targetName {
                            return (attached, "added-and-trusted", nil)
                        }
                    }
                    return (readAttachedFolder(win), "added-and-trusted", nil)
                } else {
                    return (readAttachedFolder(win), "awaiting-folder-trust", "Gemini is asking permission to access folder \(targetName). Click Allow or pass --trust-folder.")
                }
            }
        }
    }

    return (readAttachedFolder(win), "added-unverified", nil)
}

func sendCommand(
    startNew: Bool,
    ensureTask: Bool,
    targetModel: String?,
    requireModel: String?,
    workspacePath: String?,
    trustFolder: Bool,
    attachFiles: [String],
    submit: Bool,
    restoreFocus: Bool,
    delayMs: UInt32,
    submitWaitMs: UInt32? = nil,
    promptFromStdin: String? = nil
) -> SendResult {
    let prevApp = NSWorkspace.shared.frontmostApplication
    let prevAppName = prevApp?.localizedName

    guard let app = findGeminiApp() else {
        return SendResult(
            ok: false, previousApp: prevAppName, windowTitle: nil, conversationId: nil,
            taskModeEnsured: false, selectedModel: nil, modelAction: nil, attachedFolder: nil, folderAction: nil, attachedFiles: [],
            pastedLength: 0, submitted: false, submitMethod: nil, restoredFocusTo: nil,
            error: "Gemini.app is not running"
        )
    }

    var restored: String? = nil
    func restoreFocusNow() -> String? {
        guard restoreFocus, let prev = prevApp, prev.processIdentifier != app.processIdentifier else {
            return restored
        }
        prev.activate(options: [])
        restored = prevAppName
        return restored
    }
    defer {
        if restored == nil {
            _ = restoreFocusNow()
        }
    }

    app.activate(options: [.activateAllWindows])
    usleep(300_000)

    let appElem = AXUIElementCreateApplication(app.processIdentifier)
    var waited = 0
    while findMainWindow(appElem) == nil && waited < 30 {
        usleep(100_000)
        waited += 1
    }
    guard var win = findMainWindow(appElem) else {
        return SendResult(
            ok: false, previousApp: prevAppName, windowTitle: nil, conversationId: nil,
            taskModeEnsured: false, selectedModel: nil, modelAction: nil, attachedFolder: nil, folderAction: nil, attachedFiles: [],
            pastedLength: 0, submitted: false, submitMethod: nil, restoredFocusTo: restoreFocusNow(),
            error: "Gemini window did not appear"
        )
    }

    dismissStalePanels(appElem)

    if ensureTask {
        _ = exitAntigravityIfActive(appElem, &win)
    }

    _ = ensureSidebarOpen(win)
    let beforeItems = collectSidebarConversations(win, maxCount: 30)
    let beforeIds = Set(beforeItems.map { $0.info.id })
    let beforeSelectedId = beforeItems.first(where: { $0.info.selected })?.info.id

    var confirmedNewChat = false
    if startNew {
        let wasAlreadyNewChat = (beforeSelectedId == nil) && isNewChatZeroState(win)
        func triggerNewChatOnce() {
            let clicked = clickMenuItem(appElem, menuNames: ["文件", "File"], itemNames: ["发起新对话", "New Chat", "New Conversation"])
            if !clicked {
                // Shift+Cmd+O (O = keyCode 31)
                sendKey(keyCode: 31, flags: [.maskCommand, .maskShift])
            }
        }

        func verifyNewChatReady() -> Bool {
            if let updatedWin = findMainWindow(appElem) {
                win = updatedWin
            }
            if isNewChatZeroState(win) {
                return true
            }
            let currentSel = collectSidebarConversations(win, maxCount: 20).first(where: { $0.info.selected })?.info.id
            if beforeSelectedId != nil && currentSel != beforeSelectedId {
                return true
            }
            return false
        }

        triggerNewChatOnce()
        for _ in 0..<15 {
            usleep(100_000)
            if verifyNewChatReady() {
                confirmedNewChat = true
                break
            }
        }
        if !confirmedNewChat && !wasAlreadyNewChat {
            // Retry shortcut once before aborting
            sendKey(keyCode: 31, flags: [.maskCommand, .maskShift])
            for _ in 0..<10 {
                usleep(100_000)
                if verifyNewChatReady() {
                    confirmedNewChat = true
                    break
                }
            }
        }
        if !confirmedNewChat && wasAlreadyNewChat {
            confirmedNewChat = true
        }
        if !confirmedNewChat {
            return SendResult(
                ok: false, previousApp: prevAppName, windowTitle: axString(win, kAXTitleAttribute), conversationId: nil,
                taskModeEnsured: false, selectedModel: readSelectedModel(win).model, modelAction: nil, attachedFolder: readAttachedFolder(win),
                folderAction: nil, attachedFiles: readAttachedFiles(win),
                pastedLength: 0, submitted: false, submitMethod: nil, restoredFocusTo: restoreFocusNow(),
                error: "Failed to switch to a new Gemini conversation (--new); aborting to avoid modifying the previous conversation"
            )
        }
    }

    var taskModeEnsured = false
    if ensureTask {
        taskModeEnsured = ensureTaskMode(appElem, &win)
    }

    if startNew && confirmedNewChat {
        // Safe to clear leftover attachment chips only after verifying we are in a fresh new-chat draft
        _ = clearAttachedFiles(win)
    }

    var selectedModel = readSelectedModel(win).model
    var modelAction: String? = nil
    if let desiredModel = targetModel, !desiredModel.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
        let modelRes = ensureModel(appElem, win, targetModel: desiredModel)
        selectedModel = modelRes.model
        modelAction = modelRes.action
        if let err = modelRes.error {
            return SendResult(
                ok: false, previousApp: prevAppName, windowTitle: axString(win, kAXTitleAttribute), conversationId: nil,
                taskModeEnsured: taskModeEnsured, selectedModel: selectedModel, modelAction: modelAction, attachedFolder: readAttachedFolder(win),
                folderAction: nil, attachedFiles: readAttachedFiles(win),
                pastedLength: 0, submitted: false, submitMethod: nil, restoredFocusTo: restoreFocusNow(),
                error: err
            )
        }
    } else if let expectedModel = requireModel, !expectedModel.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
        if !matchesRequiredModel(selectedModel, expected: expectedModel) {
            return SendResult(
                ok: false, previousApp: prevAppName, windowTitle: axString(win, kAXTitleAttribute), conversationId: nil,
                taskModeEnsured: taskModeEnsured, selectedModel: selectedModel, modelAction: "mismatch", attachedFolder: readAttachedFolder(win),
                folderAction: nil, attachedFiles: readAttachedFiles(win),
                pastedLength: 0, submitted: false, submitMethod: nil, restoredFocusTo: restoreFocusNow(),
                error: "Model mismatch: expected '\(expectedModel)', got '\(selectedModel ?? "(unknown)")'"
            )
        }
        modelAction = "verified"
    }

    var attachedFolder: String? = readAttachedFolder(win)
    var folderAction: String? = nil
    if let wsPath = workspacePath, !wsPath.isEmpty {
        let attachRes = ensureFolderAttached(appElem: appElem, win: win, workspacePath: wsPath, trustFolder: trustFolder)
        attachedFolder = attachRes.attached
        folderAction = attachRes.action
        if let err = attachRes.error {
            return SendResult(
                ok: false, previousApp: prevAppName, windowTitle: axString(win, kAXTitleAttribute), conversationId: nil,
                taskModeEnsured: taskModeEnsured, selectedModel: selectedModel, modelAction: modelAction, attachedFolder: attachedFolder, folderAction: folderAction, attachedFiles: readAttachedFiles(win),
                pastedLength: 0, submitted: false, submitMethod: nil, restoredFocusTo: restoreFocusNow(),
                error: err
            )
        }
    }

    var attachedFiles = readAttachedFiles(win)
    for filePath in attachFiles where !filePath.isEmpty {
        let res = attachFileToComposer(appElem: appElem, win: win, filePath: filePath)
        attachedFiles = res.attached
        if let err = res.error {
            return SendResult(
                ok: false, previousApp: prevAppName, windowTitle: axString(win, kAXTitleAttribute), conversationId: nil,
                taskModeEnsured: taskModeEnsured, selectedModel: selectedModel, modelAction: modelAction, attachedFolder: attachedFolder, folderAction: folderAction, attachedFiles: attachedFiles,
                pastedLength: 0, submitted: false, submitMethod: nil, restoredFocusTo: restoreFocusNow(),
                error: err
            )
        }
    }

    guard let composer = findComposer(win) else {
        return SendResult(
            ok: false, previousApp: prevAppName, windowTitle: axString(win, kAXTitleAttribute), conversationId: nil,
            taskModeEnsured: taskModeEnsured, selectedModel: selectedModel, modelAction: modelAction, attachedFolder: attachedFolder, folderAction: folderAction, attachedFiles: attachedFiles,
            pastedLength: 0, submitted: false, submitMethod: nil, restoredFocusTo: restoreFocusNow(),
            error: "Composer AXTextArea not found"
        )
    }

    let pasteRes = pasteIntoComposer(
        app: app,
        composer: composer,
        startNew: startNew,
        delayMs: delayMs,
        promptFromStdin: promptFromStdin
    )
    let pastedLen = pasteRes.pastedLen
    let clipRestored = pasteRes.clipboardRestored
    if pastedLen == 0 && pasteRes.expectedNonEmpty {
        return SendResult(
            ok: false, previousApp: prevAppName, windowTitle: axString(win, kAXTitleAttribute), conversationId: nil,
            taskModeEnsured: taskModeEnsured, selectedModel: selectedModel, modelAction: modelAction, attachedFolder: attachedFolder, folderAction: folderAction, attachedFiles: attachedFiles,
            pastedLength: 0, submitted: false, submitMethod: nil, restoredFocusTo: restoreFocusNow(),
            clipboardRestored: clipRestored,
            error: "Paste into Gemini composer failed (pastedLength=0)"
        )
    }

    // Clipboard is already restored. If we can submit via background AXPress(send_button),
    // immediately hand focus back to the user's terminal before waiting for attachment uploads!
    if restoreFocus && (!submit || findSendButton(win) != nil) {
        _ = restoreFocusNow()
    }

    let expectedAttachNames = Set(attachFiles.filter { !$0.isEmpty }.map { URL(fileURLWithPath: $0).lastPathComponent })
    let defaultAttachWaitMs = UInt32(min(180_000, max(60_000, attachFiles.count * 30_000)))
    let effectiveSubmitWaitMs: UInt32 = submitWaitMs ?? (attachFiles.isEmpty ? 8_000 : defaultAttachWaitMs)
    var submitted = false
    var submitMethod: String? = nil
    var lastUploadingFiles: [String] = []
    if submit {
        // Wait for EVERY individual attachment to be mounted and its AXBusyIndicator to disappear,
        // plus send_button enabled, with 2-frame settle confirmation before clicking submit in background.
        let submitDeadline = Date().addingTimeInterval(Double(effectiveSubmitWaitMs) / 1000.0)
        let hadStopBeforeSubmit = isStopButtonPresent(win)
        var sawUploadingOrDisabled = !attachFiles.isEmpty
        var readyStreak = 0
        var hasAttemptedSubmit = false
        var enabledPressCount = 0
        var noButtonReturnAttempts = 0
        var lastSubmitActionAt = Date.distantPast

        func sendFocusedReturnFallback() {
            let needReactivate = restored != nil
            if needReactivate {
                app.activate(options: [.activateAllWindows])
                for _ in 0..<10 {
                    usleep(50_000)
                    if NSWorkspace.shared.frontmostApplication?.processIdentifier == app.processIdentifier { break }
                }
            }
            let targetComp = findComposer(win) ?? composer
            AXUIElementSetAttributeValue(targetComp, kAXFocusedAttribute as CFString, kCFBooleanTrue)
            usleep(80_000)
            sendKey(keyCode: 36, flags: [])
            if needReactivate {
                usleep(120_000)
                _ = restoreFocusNow()
            }
        }

        while Date() < submitDeadline {
            if isSubmissionConfirmed(
                win,
                pastedLen: pastedLen,
                hadAttachments: !attachFiles.isEmpty,
                didAttemptSubmit: hasAttemptedSubmit,
                hadStopBeforeSubmit: hadStopBeforeSubmit
            ) {
                submitted = true
                break
            }

            if !expectedAttachNames.isEmpty {
                let uploadingNow = readUploadingAttachments(win)
                lastUploadingFiles = uploadingNow
                if !uploadingNow.isEmpty {
                    // One or more specific attachments still have an active AXBusyIndicator.
                    sawUploadingOrDisabled = true
                    readyStreak = 0
                    enabledPressCount = 0
                    usleep(250_000)
                    continue
                }
                if !hasAttemptedSubmit {
                    let currentChips = Set(readAttachedFiles(win, expectedNames: expectedAttachNames))
                    if !expectedAttachNames.isSubset(of: currentChips) {
                        sawUploadingOrDisabled = true
                        readyStreak = 0
                        usleep(250_000)
                        continue
                    }
                }
            }

            if let btn = findSendButton(win) {
                if !axBool(btn, kAXEnabledAttribute) {
                    // Send button still disabled (upload finalizing) — wait without pressing Return.
                    sawUploadingOrDisabled = true
                    readyStreak = 0
                    enabledPressCount = 0
                    usleep(250_000)
                    continue
                }

                // Require 2 consecutive clean frames after uploads/disabled state before pressing.
                if sawUploadingOrDisabled {
                    readyStreak += 1
                    if readyStreak < 2 {
                        usleep(200_000)
                        continue
                    }
                    sawUploadingOrDisabled = false
                }

                let now = Date()
                if now.timeIntervalSince(lastSubmitActionAt) >= 0.45 {
                    if enabledPressCount > 0 && enabledPressCount % 5 == 0 {
                        sendFocusedReturnFallback()
                        submitMethod = "return-key-fallback"
                    } else {
                        _ = AXUIElementPerformAction(btn, kAXPressAction as CFString)
                        submitMethod = "send-button"
                    }
                    hasAttemptedSubmit = true
                    enabledPressCount += 1
                    lastSubmitActionAt = now
                }
                usleep(250_000)
            } else {
                // Fallback if send_button cannot be located via AX
                let now = Date()
                if now.timeIntervalSince(lastSubmitActionAt) >= 1.0 {
                    sendFocusedReturnFallback()
                    submitMethod = noButtonReturnAttempts == 0 ? "return-key" : "return-key-retry"
                    hasAttemptedSubmit = true
                    noButtonReturnAttempts += 1
                    lastSubmitActionAt = now
                }
                usleep(250_000)
            }
        }

        if !submitted && isSubmissionConfirmed(
            win,
            pastedLen: pastedLen,
            hadAttachments: !attachFiles.isEmpty,
            didAttemptSubmit: hasAttemptedSubmit,
            hadStopBeforeSubmit: hadStopBeforeSubmit
        ) {
            submitted = true
        }
    }

    if restored == nil {
        _ = restoreFocusNow()
    }

    if submit && !submitted {
        let waitSec = Int(round(Double(effectiveSubmitWaitMs) / 1000.0))
        let uploadingNote = lastUploadingFiles.isEmpty
            ? "send button stayed disabled or composer did not clear"
            : "still uploading: \(lastUploadingFiles.joined(separator: ", "))"
        return SendResult(
            ok: false,
            previousApp: prevAppName,
            windowTitle: axString(win, kAXTitleAttribute),
            conversationId: nil,
            taskModeEnsured: taskModeEnsured,
            selectedModel: selectedModel,
            modelAction: modelAction,
            attachedFolder: attachedFolder,
            folderAction: folderAction,
            attachedFiles: attachedFiles,
            pastedLength: pastedLen,
            submitted: false,
            submitMethod: submitMethod,
            restoredFocusTo: restored,
            clipboardRestored: clipRestored,
            error: "Prompt was pasted but not submitted within \(waitSec)s (\(uploadingNote))"
        )
    }

    var conversationId: String? = nil
    if submitted {
        if startNew {
            for _ in 0..<50 {
                let afterItems = collectSidebarConversations(win, maxCount: 20)
                if let newSelected = afterItems.first(where: { !beforeIds.contains($0.info.id) && $0.info.selected }) {
                    conversationId = newSelected.info.id
                    break
                }
                if let newAny = afterItems.first(where: { !beforeIds.contains($0.info.id) }) {
                    conversationId = newAny.info.id
                    break
                }
                usleep(100_000)
            }
            if conversationId == nil {
                let currentSel = collectSidebarConversations(win, maxCount: 20).first(where: { $0.info.selected })?.info.id
                if currentSel != beforeSelectedId {
                    conversationId = currentSel
                }
            }
        } else {
            conversationId = collectSidebarConversations(win, maxCount: 20).first(where: { $0.info.selected })?.info.id
        }
    }

    return SendResult(
        ok: true,
        previousApp: prevAppName,
        windowTitle: axString(win, kAXTitleAttribute),
        conversationId: conversationId,
        taskModeEnsured: taskModeEnsured,
        selectedModel: selectedModel,
        modelAction: modelAction,
        attachedFolder: attachedFolder,
        folderAction: folderAction,
        attachedFiles: attachedFiles,
        pastedLength: pastedLen,
        submitted: submitted,
        submitMethod: submitMethod,
        restoredFocusTo: restored,
        clipboardRestored: clipRestored,
        error: nil
    )
}

func conversationsCommand(ensureSidebar: Bool) -> ConversationsResult {
    let trusted = AXIsProcessTrusted()
    guard let app = findGeminiApp() else {
        return ConversationsResult(
            ok: false, running: false, trusted: trusted, sidebarOpen: false,
            activeConversationId: nil, conversations: [], error: "Gemini.app is not running"
        )
    }
    let appElem = AXUIElementCreateApplication(app.processIdentifier)
    guard let win = findMainWindow(appElem) else {
        return ConversationsResult(
            ok: false, running: true, trusted: trusted, sidebarOpen: false,
            activeConversationId: nil, conversations: [], error: "No open Gemini window"
        )
    }
    let sidebarOpen = ensureSidebar ? ensureSidebarOpen(win) : !collectSidebarConversations(win, maxCount: 1).isEmpty
    let items = collectSidebarConversations(win, maxCount: 50).map { $0.info }
    return ConversationsResult(
        ok: true,
        running: true,
        trusted: trusted,
        sidebarOpen: sidebarOpen,
        activeConversationId: items.first(where: { $0.selected })?.id,
        conversations: items,
        error: nil
    )
}

func switchConversationCommand(rawId: String) -> SwitchResult {
    let targetId = normalizeConversationId(rawId)
    guard let app = findGeminiApp() else {
        return SwitchResult(
            ok: false, conversationId: targetId, alreadySelected: false, selected: false,
            title: nil, description: nil, error: "Gemini.app is not running"
        )
    }
    let appElem = AXUIElementCreateApplication(app.processIdentifier)
    guard let win = findMainWindow(appElem) else {
        return SwitchResult(
            ok: false, conversationId: targetId, alreadySelected: false, selected: false,
            title: nil, description: nil, error: "No open Gemini window"
        )
    }
    _ = ensureSidebarOpen(win)
    let items = collectSidebarConversations(win, maxCount: 50)
    guard let match = items.first(where: { $0.info.id == targetId }) else {
        return SwitchResult(
            ok: false, conversationId: targetId, alreadySelected: false, selected: false,
            title: nil, description: nil, error: "Conversation not found in sidebar: \(targetId)"
        )
    }
    if match.info.selected {
        return SwitchResult(
            ok: true, conversationId: targetId, alreadySelected: true, selected: true,
            title: match.info.title, description: match.info.description, error: nil
        )
    }

    // SwiftUI AXPress on sidebar rows often returns -25205 while still performing the switch,
    // so verify success via post-press AXSelected state.
    _ = AXUIElementPerformAction(match.elem, kAXPressAction as CFString)
    for _ in 0..<12 {
        usleep(100_000)
        if let updated = collectSidebarConversations(win, maxCount: 50).first(where: { $0.info.id == targetId }),
           updated.info.selected {
            return SwitchResult(
                ok: true, conversationId: targetId, alreadySelected: false, selected: true,
                title: updated.info.title, description: updated.info.description, error: nil
            )
        }
    }

    return SwitchResult(
        ok: false, conversationId: targetId, alreadySelected: false, selected: false,
        title: match.info.title, description: match.info.description,
        error: "Pressed conversation \(targetId) but selection did not switch"
    )
}

func saveImagesCommand(outDir: String, prefix: String, saveAll: Bool, restoreFocus: Bool) -> SaveImagesResult {
    let normDir = normalizePath(outDir)
    do {
        try FileManager.default.createDirectory(atPath: normDir, withIntermediateDirectories: true)
    } catch {
        return SaveImagesResult(
            ok: false, conversationId: nil, outDir: normDir, cardCount: 0,
            savedFiles: [], restoredFocusTo: nil, error: "Failed to create output dir: \(error.localizedDescription)"
        )
    }

    let prevApp = NSWorkspace.shared.frontmostApplication
    let prevAppName = prevApp?.localizedName

    guard let app = findGeminiApp() else {
        return SaveImagesResult(
            ok: false, conversationId: nil, outDir: normDir, cardCount: 0,
            savedFiles: [], restoredFocusTo: nil, error: "Gemini.app is not running"
        )
    }

    app.activate(options: [.activateAllWindows])
    usleep(300_000)

    let appElem = AXUIElementCreateApplication(app.processIdentifier)
    guard let win = findMainWindow(appElem) else {
        if restoreFocus, let prev = prevApp, prev.processIdentifier != app.processIdentifier {
            prev.activate(options: [])
        }
        return SaveImagesResult(
            ok: false, conversationId: nil, outDir: normDir, cardCount: 0,
            savedFiles: [], restoredFocusTo: prevAppName, error: "No open Gemini window"
        )
    }

    // Dismiss any stale save-panel / open-panel before scanning image cards
    dismissStalePanels(appElem)

    let activeConvId = collectSidebarConversations(win, maxCount: 30).first(where: { $0.info.selected })?.info.id
    var cards: [AXUIElement] = []
    for _ in 0..<20 {
        cards = collectElements(win, maxDepth: 16).filter {
            axString($0, kAXRoleAttribute) == (kAXButtonRole as String)
                && (axString($0, kAXIdentifierAttribute) ?? "").hasPrefix("tab_stop_rich_image_card_")
        }
        if !cards.isEmpty { break }
        usleep(100_000)
    }

    if cards.isEmpty {
        if restoreFocus, let prev = prevApp, prev.processIdentifier != app.processIdentifier {
            prev.activate(options: [])
        }
        return SaveImagesResult(
            ok: false, conversationId: activeConvId, outDir: normDir, cardCount: 0,
            savedFiles: [], restoredFocusTo: prevAppName, error: "No generated image cards found in active conversation"
        )
    }

    let targetIndices = saveAll ? Array(0..<cards.count) : [cards.count - 1]
    var savedFiles: [String] = []
    var errMsg: String? = nil

    for (pos, idx) in targetIndices.enumerated() {
        let card = cards[idx]
        _ = AXUIElementPerformAction(card, kAXShowMenuAction as CFString)

        var saveItem: AXUIElement? = nil
        let saveTitles = ["保存图片…", "保存图片...", "Save Image…", "Save Image..."]
        for _ in 0..<15 {
            usleep(100_000)
            for e in collectElements(win, maxDepth: 16) {
                guard axString(e, kAXRoleAttribute) == (kAXMenuItemRole as String) else { continue }
                let t = axString(e, kAXTitleAttribute) ?? ""
                if saveTitles.contains(t) {
                    saveItem = e
                    break
                }
            }
            if saveItem != nil { break }
        }

        guard let mi = saveItem else {
            sendKey(keyCode: 53)
            errMsg = "Could not locate '保存图片… / Save Image…' menu item on image card \(idx)"
            break
        }

        _ = AXUIElementPerformAction(mi, kAXPressAction as CFString)

        // Gemini downloads the full-resolution image from cloud before presenting NSSavePanel (can take ~10-20s)
        var savePanel: AXUIElement? = nil
        for _ in 0..<300 {
            usleep(100_000)
            if let p = findPanel(appElem, ids: ["save-panel"], titles: ["保存", "Save"]) {
                savePanel = p
                break
            }
        }

        guard let panel = savePanel else {
            errMsg = "NSSavePanel did not appear after clicking Save Image"
            break
        }

        let nav = navigatePanelToPath(panel: panel, targetPath: normDir)
        if !nav.ok {
            errMsg = nav.error
            break
        }

        let baseName = targetIndices.count == 1 ? "\(prefix).jpg" : "\(prefix)-\(pos + 1).jpg"
        let destPath = URL(fileURLWithPath: normDir).appendingPathComponent(baseName).path
        if FileManager.default.fileExists(atPath: destPath) {
            try? FileManager.default.removeItem(atPath: destPath)
        }

        let panelElems = collectElements(panel, maxDepth: 12)
        if let nameTF = panelElems.first(where: {
            axString($0, kAXRoleAttribute) == (kAXTextFieldRole as String)
                && axString($0, kAXIdentifierAttribute) == "saveAsNameTextField"
        }) ?? panelElems.first(where: {
            axString($0, kAXRoleAttribute) == (kAXTextFieldRole as String)
                && axString($0, kAXIdentifierAttribute) != "PathTextField"
        }) {
            AXUIElementSetAttributeValue(nameTF, kAXFocusedAttribute as CFString, kCFBooleanTrue)
            AXUIElementSetAttributeValue(nameTF, kAXValueAttribute as CFString, baseName as CFString)
            usleep(150_000)
        }

        if let okBtn = findButton(panel, id: "OKButton") {
            _ = AXUIElementPerformAction(okBtn, kAXPressAction as CFString)
        } else {
            sendKey(keyCode: 36)
        }

        var savedOk = false
        var lastSavedSize: Int64 = -1
        var stableSizeTicks = 0
        for _ in 0..<200 {
            usleep(150_000)
            let panelStillOpen = findPanel(appElem, ids: ["save-panel"], titles: ["保存", "Save"]) != nil
            if !panelStillOpen,
               let attrs = try? FileManager.default.attributesOfItem(atPath: destPath),
               let size = attrs[.size] as? NSNumber,
               size.int64Value > 0 {
                if size.int64Value == lastSavedSize {
                    stableSizeTicks += 1
                    // Wait at least 600ms (4x150ms) with valid image trailer, or 900ms (6x150ms) fallback
                    if stableSizeTicks >= 4 && (hasValidImageTrailer(destPath) || stableSizeTicks >= 6) {
                        savedOk = true
                        break
                    }
                } else {
                    lastSavedSize = size.int64Value
                    stableSizeTicks = 0
                }
            }
        }

        if savedOk {
            savedFiles.append(destPath)
        } else {
            errMsg = "Timed out verifying saved image at \(destPath)"
            break
        }
    }

    var restored: String? = nil
    if restoreFocus, let prev = prevApp, prev.processIdentifier != app.processIdentifier {
        prev.activate(options: [])
        restored = prevAppName
    }

    return SaveImagesResult(
        ok: errMsg == nil && !savedFiles.isEmpty,
        conversationId: activeConvId,
        outDir: normDir,
        cardCount: cards.count,
        savedFiles: savedFiles,
        restoredFocusTo: restored,
        error: errMsg
    )
}

func findComposerContainer(_ win: AXUIElement) -> AXUIElement? {
    guard let composer = findComposer(win) else { return nil }
    var best: AXUIElement = composer
    var cur: AXUIElement = composer
    for _ in 0..<6 {
        guard let parent = axParent(cur) else { break }
        let role = axString(parent, kAXRoleAttribute) ?? ""
        if role == (kAXWindowRole as String) || role == (kAXSplitGroupRole as String) {
            break
        }
        let descendants = collectElements(parent, maxDepth: 10)
        let containsSidebar = descendants.contains { (axString($0, kAXIdentifierAttribute) ?? "").hasPrefix("sidebar.conversation.") }
        if containsSidebar || descendants.count > 120 {
            break
        }
        best = parent
        cur = parent
        // Once we include the model selector or send/mic button, we have the full composer bar
        let hasToolbar = descendants.contains {
            let id = axString($0, kAXIdentifierAttribute) ?? ""
            return id == "tab_stop_model_selector" || id == "mic_button" || id == "send_button" || id == "stop_button"
        }
        if hasToolbar && descendants.count >= 8 {
            // Walk at most one more level in case attachment tray is a sibling group above the toolbar
            if let grand = axParent(parent) {
                let gRole = axString(grand, kAXRoleAttribute) ?? ""
                if gRole != (kAXWindowRole as String) && gRole != (kAXSplitGroupRole as String) {
                    let gDesc = collectElements(grand, maxDepth: 10)
                    let gHasSidebar = gDesc.contains { (axString($0, kAXIdentifierAttribute) ?? "").hasPrefix("sidebar.conversation.") }
                    let gHasCopy = gDesc.contains { (axString($0, kAXIdentifierAttribute) ?? "") == "copy-button" }
                    if !gHasSidebar && !gHasCopy && gDesc.count <= 120 {
                        best = grand
                    }
                }
            }
            break
        }
    }
    return best
}

func dumpComposerTreeCommand() -> [String: Any] {
    guard let app = findGeminiApp() else {
        return ["ok": false, "error": "Gemini.app is not running"]
    }
    let appElem = AXUIElementCreateApplication(app.processIdentifier)
    guard let win = findMainWindow(appElem) else {
        return ["ok": false, "error": "No open Gemini window"]
    }
    guard let root = findComposerContainer(win) else {
        return ["ok": false, "error": "Composer container not found"]
    }

    var nodes: [[String: Any]] = []
    func walk(_ elem: AXUIElement, depth: Int) {
        if depth > 12 || nodes.count > 150 { return }
        let role = axString(elem, kAXRoleAttribute) ?? ""
        let subrole = axString(elem, kAXSubroleAttribute) ?? ""
        let id = axString(elem, kAXIdentifierAttribute) ?? ""
        let desc = axString(elem, kAXDescriptionAttribute) ?? ""
        let help = axString(elem, kAXHelpAttribute) ?? ""
        let title = axString(elem, kAXTitleAttribute) ?? ""
        let enabled = axBool(elem, kAXEnabledAttribute)
        let selected = axBool(elem, kAXSelectedAttribute)
        let rawVal = axString(elem, kAXValueAttribute) ?? ""
        let valPreview = rawVal.count > 40 ? String(rawVal.prefix(40)) + "..." : rawVal

        var item: [String: Any] = ["depth": depth, "role": role, "enabled": enabled]
        if !subrole.isEmpty { item["subrole"] = subrole }
        if !id.isEmpty { item["id"] = id }
        if !desc.isEmpty { item["desc"] = desc }
        if !help.isEmpty { item["help"] = help }
        if !title.isEmpty { item["title"] = title }
        if selected { item["selected"] = true }
        if !valPreview.isEmpty { item["value"] = valPreview }
        nodes.append(item)

        for child in axChildren(elem) {
            walk(child, depth: depth + 1)
        }
    }
    walk(root, depth: 0)
    return [
        "ok": true,
        "windowTitle": axString(win, kAXTitleAttribute) ?? "",
        "nodeCount": nodes.count,
        "nodes": nodes
    ]
}

func pressLastCopyButton() -> [String: Any] {
    guard let app = findGeminiApp() else {
        return ["ok": false, "error": "Gemini.app is not running"]
    }
    let appElem = AXUIElementCreateApplication(app.processIdentifier)
    guard let win = findMainWindow(appElem) else {
        return ["ok": false, "error": "No open Gemini window"]
    }
    let elems = collectElements(win)
    var lastBtn: AXUIElement? = nil
    for e in elems {
        if axString(e, kAXRoleAttribute) == (kAXButtonRole as String),
           axString(e, kAXIdentifierAttribute) == "copy-button" {
            lastBtn = e
        }
    }
    guard let btn = lastBtn else {
        return ["ok": false, "error": "No copy-button found"]
    }
    let err = AXUIElementPerformAction(btn, kAXPressAction as CFString)
    usleep(200_000)
    return ["ok": err == .success, "windowTitle": axString(win, kAXTitleAttribute) ?? ""]
}

let args = Array(CommandLine.arguments.dropFirst())
let cmd = args.first ?? "inspect"
let encoder = JSONEncoder()
encoder.outputFormatting = [.prettyPrinted]

switch cmd {
case "inspect":
    let res = inspect()
    let data = try! encoder.encode(res)
    print(String(data: data, encoding: .utf8)!)
case "send":
    let startNew = args.contains("--new")
    let ensureTask = !args.contains("--no-task-mode")
    let trustFolder = args.contains("--trust-folder")
    let submit = !args.contains("--no-submit")
    let restoreFocus = !args.contains("--no-restore-focus")
    var delayMs: UInt32 = 250
    if let idx = args.firstIndex(of: "--delay-ms"), idx + 1 < args.count, let v = UInt32(args[idx + 1]) {
        delayMs = v
    }
    var submitWaitMs: UInt32? = nil
    if let idx = args.firstIndex(of: "--submit-wait-ms"), idx + 1 < args.count, let v = UInt32(args[idx + 1]) {
        submitWaitMs = v
    }
    var targetModel: String? = nil
    if let idx = args.firstIndex(of: "--model"), idx + 1 < args.count {
        targetModel = args[idx + 1]
    }
    var requireModel: String? = nil
    if let idx = args.firstIndex(of: "--require-model"), idx + 1 < args.count {
        requireModel = args[idx + 1]
    }
    var workspacePath: String? = nil
    if let idx = args.firstIndex(of: "--workspace"), idx + 1 < args.count {
        workspacePath = args[idx + 1]
    }
    var attachFiles: [String] = []
    for (i, arg) in args.enumerated() {
        if arg == "--attach-file", i + 1 < args.count {
            attachFiles.append(args[i + 1])
        }
    }
    var promptFromStdin: String? = nil
    if args.contains("--prompt-stdin") {
        let stdinData = FileHandle.standardInput.readDataToEndOfFile()
        promptFromStdin = String(data: stdinData, encoding: .utf8) ?? ""
    }
    let res = sendCommand(
        startNew: startNew,
        ensureTask: ensureTask,
        targetModel: targetModel,
        requireModel: requireModel,
        workspacePath: workspacePath,
        trustFolder: trustFolder,
        attachFiles: attachFiles,
        submit: submit,
        restoreFocus: restoreFocus,
        delayMs: delayMs,
        submitWaitMs: submitWaitMs,
        promptFromStdin: promptFromStdin
    )
    let data = try! encoder.encode(res)
    print(String(data: data, encoding: .utf8)!)
    if !res.ok { exit(1) }
case "set-model":
    guard args.count >= 2 else {
        fputs("Usage: gemini-ax set-model <model-name>\n", stderr)
        exit(2)
    }
    let res = setModelCommand(targetModel: args[1])
    let data = try! encoder.encode(res)
    print(String(data: data, encoding: .utf8)!)
    if !res.ok { exit(1) }
case "conversations":
    let ensureSidebar = args.contains("--ensure-sidebar")
    let res = conversationsCommand(ensureSidebar: ensureSidebar)
    let data = try! encoder.encode(res)
    print(String(data: data, encoding: .utf8)!)
    if !res.ok { exit(1) }
case "switch":
    guard args.count >= 2 else {
        fputs("Usage: gemini-ax switch <conversation-id>\n", stderr)
        exit(2)
    }
    let res = switchConversationCommand(rawId: args[1])
    let data = try! encoder.encode(res)
    print(String(data: data, encoding: .utf8)!)
    if !res.ok { exit(1) }
case "save-images":
    var outDir = FileManager.default.currentDirectoryPath
    if let idx = args.firstIndex(of: "--out-dir"), idx + 1 < args.count {
        outDir = args[idx + 1]
    }
    var prefix = "gemini-image"
    if let idx = args.firstIndex(of: "--prefix"), idx + 1 < args.count {
        prefix = args[idx + 1]
    }
    let saveAll = args.contains("--all")
    let restoreFocus = !args.contains("--no-restore-focus")
    let res = saveImagesCommand(outDir: outDir, prefix: prefix, saveAll: saveAll, restoreFocus: restoreFocus)
    let data = try! encoder.encode(res)
    print(String(data: data, encoding: .utf8)!)
    if !res.ok { exit(1) }
case "composer-tree":
    let res = dumpComposerTreeCommand()
    let data = try! JSONSerialization.data(withJSONObject: res, options: [.prettyPrinted])
    print(String(data: data, encoding: .utf8)!)
    if (res["ok"] as? Bool) != true { exit(1) }
case "approve":
    var decision = "allow"
    if let idx = args.firstIndex(of: "--decision"), idx + 1 < args.count {
        decision = args[idx + 1]
    }
    var customLabel: String? = nil
    if let idx = args.firstIndex(of: "--label"), idx + 1 < args.count {
        customLabel = args[idx + 1]
    }
    var convId: String? = nil
    if let idx = args.firstIndex(of: "--conversation"), idx + 1 < args.count {
        convId = args[idx + 1]
    }
    let restoreFocus = !args.contains("--no-restore-focus")
    let res = approveCommand(
        decision: decision,
        customLabel: customLabel,
        conversationId: convId,
        restoreFocus: restoreFocus
    )
    let data = try! encoder.encode(res)
    print(String(data: data, encoding: .utf8)!)
    if !res.ok { exit(1) }
case "press-copy":
    let res = pressLastCopyButton()
    let data = try! JSONSerialization.data(withJSONObject: res, options: [.prettyPrinted])
    print(String(data: data, encoding: .utf8)!)
    if (res["ok"] as? Bool) != true { exit(1) }
case "selftest":
    let res = runSelfTests()
    let data = try! JSONSerialization.data(withJSONObject: res, options: [.prettyPrinted])
    print(String(data: data, encoding: .utf8)!)
    if (res["ok"] as? Bool) != true { exit(1) }
default:
    fputs("Usage: gemini-ax <inspect|conversations|switch|set-model|send|approve|save-images|press-copy|selftest>\n", stderr)
    exit(2)
}
