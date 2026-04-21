import { useState } from "react";
import { Card, CardContent } from "./ui/card";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { Button } from "./ui/button";
import { FileText } from "lucide-react";

export function LoginCard({ onLogin }: { onLogin: () => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    // Handle sign in logic here
    console.log("Sign in with:", { email, password });
    onLogin();
  };

  return (
    <Card className="w-full max-w-md shadow-sm">
      <CardContent className="pt-12 pb-8 px-8">
        {/* Logo */}
        <div className="flex justify-center mb-10">
          <div className="flex items-center gap-2">
            <FileText className="size-8" strokeWidth={1.5} />
            <span className="text-xl tracking-tight">DocFlow</span>
          </div>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="space-y-6">
          {/* Email Field */}
          <div className="space-y-2">
            <Label htmlFor="email">Email</Label>
            <Input
              id="email"
              type="email"
              placeholder="name@company.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </div>

          {/* Password Field */}
          <div className="space-y-2">
            <Label htmlFor="password">Password</Label>
            <Input
              id="password"
              type="password"
              placeholder="••••••••"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </div>

          {/* Sign In Button */}
          <Button type="submit" className="w-full h-11 mt-8">
            Sign In
          </Button>
        </form>

        {/* Sign Up Link */}
        <div className="mt-6 text-center">
          <p className="text-sm text-muted-foreground">
            Don't have an account?{" "}
            <a
              href="#"
              className="text-foreground hover:underline underline-offset-2"
              onClick={(e) => {
                e.preventDefault();
                console.log("Navigate to sign up");
              }}
            >
              Sign up
            </a>
          </p>
        </div>
      </CardContent>
    </Card>
  );
}