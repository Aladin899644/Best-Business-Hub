import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";

interface Props {
  children: ReactNode;
  fallbackTitle?: string;
}

interface State {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, errorMessage: "" };

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      errorMessage: error?.message || "অপ্রত্যাশিত একটি ত্রুটি ঘটেছে।"
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Workspace ErrorBoundary:", error, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-[280px] flex flex-col items-center justify-center rounded-xl border border-[#263445] bg-[#17212d] p-8 text-center">
          <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-[#ef4444]/15 text-[#ef4444]">
            <AlertTriangle className="h-6 w-6" />
          </div>
          <h2 className="text-lg font-semibold text-[#f8fafc]">
            {this.props.fallbackTitle || "এই অংশটি লোড করতে সমস্যা হয়েছে"}
          </h2>
          <p className="mt-2 max-w-md text-sm text-[#94a3b8]">
            {this.state.errorMessage}
          </p>
          <button
            type="button"
            onClick={() => this.setState({ hasError: false, errorMessage: "" })}
            className="mt-5 inline-flex items-center gap-2 rounded-lg bg-[#10b981] px-4 py-2 text-sm font-medium text-[#0b1117] transition hover:bg-[#059669] hover:text-white"
          >
            <RotateCcw className="h-4 w-4" />
            আবার চেষ্টা করুন
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
