import { Component, type ErrorInfo, type ReactNode } from "react";
import { Button } from "./ui/button";

/**
 * Một trang lỗi khi vẽ (hoặc không tải được phần trang nạp sau) thì chỉ trang đó báo lỗi; thanh bên và các trang khác vẫn dùng được.
 * Đổi trang (resetKey đổi) là thử lại.
 */
export class ErrorBoundary extends Component<{ resetKey: string; children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Trang bị lỗi khi hiển thị:", error, info.componentStack);
  }

  componentDidUpdate(prev: { resetKey: string }) {
    if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null });
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="flex h-screen flex-col items-center justify-center gap-3 px-10 text-center">
        <p className="text-[15px] font-medium text-bright">Trang này gặp lỗi khi hiển thị.</p>
        <p className="max-w-[60ch] text-[13px] text-muted">{this.state.error.message}</p>
        <div className="flex gap-2">
          <Button variant="ghost" onClick={() => this.setState({ error: null })}>Thử lại</Button>
          <Button onClick={() => location.reload()}>Tải lại app</Button>
        </div>
      </div>
    );
  }
}
